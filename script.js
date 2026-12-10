import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

// BLOOM Supabase connection
const SUPABASE_URL = "https://swsymkplcabspjmwbnul.supabase.co";
const SUPABASE_PUBLISHABLE_KEY =
  "sb_publishable_SzjMrWilakik8kBfxGVqcw_CwFRPjgO";

const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

const $ = (id) => document.getElementById(id);

const money = (amount) =>
  new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency: "EUR",
  }).format(Number(amount || 0));

let currentUser = null;
let isRegistering = false;
let selectedRecipient = null;
let refreshTimer = null;
let lookupTimer = null;
let activePage = "overview";
let isLoadingUser = false;

function safeText(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;",
      })[char],
  );
}

function setAuthMode(register) {
  isRegistering = register;

  $("authTitle").textContent = register ? "Hello, lovely." : "Welcome back.";

  $("authDescription").textContent = register
    ? "Your little account is waiting for you."
    : "Your BLOOM account missed you.";

  $("registerFields").classList.toggle("hidden", !register);

  $("authSubmit").innerHTML = register
    ? "Create my account <span>♡</span>"
    : "Log in <span>♡</span>";

  $("switchText").textContent = register
    ? "Already have an account?"
    : "New to BLOOM?";

  $("switchAuth").textContent = register ? "Log in" : "Create account";

  $("authError").textContent = "";

  $("password").autocomplete = register ? "new-password" : "current-password";
}

function showError(id, message) {
  const element = $(id);
  if (element) element.textContent = message || "";
}

function showAuth(message = "") {
  stopLiveRefresh();

  $("appScreen").classList.add("hidden");
  $("authScreen").classList.remove("hidden");

  showError("authError", message);
}

function showSuccess(title, message) {
  $("successTitle").textContent = title;
  $("successMessage").textContent = message;
  $("successModal").classList.remove("hidden");
}

function formatDate(value) {
  return new Date(value).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function setBusy(button, busy, busyText = "Please wait…") {
  if (!button) return;

  if (busy) {
    if (!button.dataset.originalHTML) {
      button.dataset.originalHTML = button.innerHTML;
    }

    button.disabled = true;
    button.textContent = busyText;
  } else {
    button.disabled = false;

    if (button.dataset.originalHTML) {
      button.innerHTML = button.dataset.originalHTML;
      delete button.dataset.originalHTML;
    }
  }
}

async function getSessionUser() {
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error) throw error;

  return user;
}

// LOAD USER AND DATABASE DATA
async function loadCurrentUser() {
  if (isLoadingUser) return;

  isLoadingUser = true;

  try {
    const authUser = await getSessionUser();

    if (!authUser) {
      currentUser = null;
      stopLiveRefresh();
      showAuth();
      return;
    }

    const [profileResult, walletResult, transactionResult, notificationResult] =
      await Promise.all([
        supabase
          .from("profiles")
          .select("id, username, full_name, account_number, role, created_at")
          .eq("id", authUser.id)
          .single(),

        supabase
          .from("wallets")
          .select("balance")
          .eq("user_id", authUser.id)
          .single(),

        supabase
          .from("transactions")
          .select("*")
          .or(`sender_id.eq.${authUser.id},receiver_id.eq.${authUser.id}`)
          .order("created_at", { ascending: false }),

        supabase
          .from("notifications")
          .select("*")
          .eq("user_id", authUser.id)
          .order("created_at", { ascending: false }),
      ]);

    // Show the exact database error.
    if (profileResult.error) {
      throw new Error("Profile error: " + profileResult.error.message);
    }

    if (walletResult.error) {
      throw new Error("Wallet error: " + walletResult.error.message);
    }

    if (transactionResult.error) {
      throw new Error("Transactions error: " + transactionResult.error.message);
    }

    if (notificationResult.error) {
      throw new Error(
        "Notifications error: " + notificationResult.error.message,
      );
    }

    const profile = profileResult.data;
    const wallet = walletResult.data;

    if (!profile) {
      throw new Error("Your BLOOM profile was not found.");
    }

    if (!wallet) {
      throw new Error("Your wallet was not found in the database.");
    }

    currentUser = {
      id: authUser.id,
      email: authUser.email || "",
      name: profile.full_name || profile.username || "BLOOM user",
      username: profile.username,
      accountNumber: profile.account_number || "Not assigned",
      role: profile.role,
      balance: Number(wallet.balance || 0),
      transactions: transactionResult.data || [],
      notifications: notificationResult.data || [],
    };

    renderApp();
    startLiveRefresh();
  } finally {
    isLoadingUser = false;
  }
}

// AUTOMATIC DATA REFRESH
function startLiveRefresh() {
  stopLiveRefresh();

  refreshTimer = window.setInterval(async () => {
    if (!currentUser) return;

    try {
      const [wallet, transactions, notifications] = await Promise.all([
        supabase
          .from("wallets")
          .select("balance")
          .eq("user_id", currentUser.id)
          .single(),

        supabase
          .from("transactions")
          .select("*")
          .or(`sender_id.eq.${currentUser.id},receiver_id.eq.${currentUser.id}`)
          .order("created_at", { ascending: false }),

        supabase
          .from("notifications")
          .select("*")
          .eq("user_id", currentUser.id)
          .order("created_at", { ascending: false }),
      ]);

      if (!wallet.error && !transactions.error && !notifications.error) {
        currentUser.balance = Number(wallet.data.balance || 0);
        currentUser.transactions = transactions.data || [];
        currentUser.notifications = notifications.data || [];

        renderApp();
      }
    } catch (error) {
      console.error("BLOOM refresh:", error);
    }
  }, 7000);
}

function stopLiveRefresh() {
  if (refreshTimer) {
    window.clearInterval(refreshTimer);
  }

  refreshTimer = null;
}

// RENDER APPLICATION
function renderApp() {
  if (!currentUser) return;

  $("authScreen").classList.add("hidden");
  $("appScreen").classList.remove("hidden");

  const firstName = (currentUser.name || "Lovely").split(" ")[0];

  $("welcomeTitle").innerHTML = `Hello, ${safeText(firstName)}! <span>♡</span>`;

  $("userAvatar").textContent = firstName[0].toUpperCase();

  $("profileAvatar").textContent = firstName[0].toUpperCase();

  $("miniName").textContent = currentUser.name;
  $("miniUsername").textContent = "@" + currentUser.username;

  $("miniAccountNumber").textContent = currentUser.accountNumber;

  $("profileName").textContent = currentUser.name;

  $("profileUsername").textContent = "@" + currentUser.username;

  $("profileAccountNumber").textContent = currentUser.accountNumber;

  $("profileEmail").textContent = currentUser.email;

  $("cardHolder").textContent = currentUser.name.toUpperCase();

  $("balanceAmount").textContent = money(currentUser.balance);

  $("currentDate").textContent = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date());

  renderTransactions();
  renderNotifications();
  renderAdminTools();

  // Keep the currently selected page.
  showPage(activePage);
}

// NAVIGATION
function showPage(page) {
  activePage = page;

  document.querySelectorAll(".page").forEach((p) => {
    p.classList.add("hidden");
  });

  const target = $(page + "Page");

  if (target) {
    target.classList.remove("hidden");
  }

  document.querySelectorAll(".nav-item").forEach((button) => {
    button.classList.toggle("active", button.dataset.page === page);
  });

  $("notificationPanel").classList.add("hidden");
}

// TRANSACTIONS
function renderTransactions() {
  const transactions = currentUser?.transactions || [];

  const row = (tx) => {
    const incoming = tx.receiver_id === currentUser.id;
    const topup = tx.type === "topup";
    const positive = incoming || topup;

    const otherName = topup
      ? "BLOOM top-up"
      : positive
        ? tx.sender_username || "BLOOM user"
        : tx.receiver_username || "BLOOM user";

    const note =
      tx.note ||
      (topup ? "Account top-up" : positive ? "Money received" : "Money sent");

    return `
      <div class="transaction-row">
        <div class="transaction-icon ${positive ? "incoming" : ""}">
          ${positive ? "↙" : "↗"}
        </div>

        <div class="transaction-info">
          <strong>
            ${positive ? "From " : "To "}${safeText(otherName)}
          </strong>
          <small>
            ${safeText(note)} · ${formatDate(tx.created_at)}
          </small>
        </div>

        <div class="transaction-amount ${positive ? "positive" : "negative"}">
          ${positive ? "+" : "−"}${money(tx.amount)}
        </div>
      </div>
    `;
  };

  const empty = `
    <div class="empty-state">
      <span>♡</span>
      No transactions yet. Your story starts here.
    </div>
  `;

  $("recentTransactions").innerHTML = transactions.length
    ? transactions.slice(0, 4).map(row).join("")
    : empty;

  $("allTransactions").innerHTML = transactions.length
    ? transactions.map(row).join("")
    : empty;

  $("balanceAmount").textContent = money(currentUser.balance);
}

// NOTIFICATIONS
function renderNotifications() {
  const notifications = currentUser?.notifications || [];

  $("notificationDot").style.display = notifications.some((n) => !n.read_at)
    ? "block"
    : "none";

  $("notificationList").innerHTML = notifications.length
    ? notifications
        .map(
          (n) => `
        <div class="notification-item">
          ${safeText(n.message)}
          <small>${formatDate(n.created_at)}</small>
        </div>
      `,
        )
        .join("")
    : `
        <div class="empty-state">
          No new notifications. ♡
        </div>
      `;
}

// ADMIN PANEL
function renderAdminTools() {
  const old = $("adminTools");

  if (old) old.remove();

  if (currentUser.role !== "admin") return;

  const panel = document.createElement("section");

  panel.id = "adminTools";
  panel.className = "form-card";
  panel.style.maxWidth = "430px";
  panel.style.marginTop = "18px";

  panel.innerHTML = `
    <div class="form-card-heading">
      <span class="form-icon pink-icon">✦</span>

      <div>
        <strong>Owner's little control room</strong>
        <small>Only your admin account can use this.</small>
      </div>
    </div>

    <form id="topupForm">
      <label>Account to top up</label>

      <input
        id="topupUsername"
        value="${safeText(currentUser.username)}"
        required
      />

      <label>Amount</label>

      <div class="amount-input">
        <input
          id="topupAmount"
          type="number"
          min="0.01"
          step="0.01"
          placeholder="0.00"
          required
        />

        <span>EUR €</span>
      </div>

      <p id="topupError" class="error-message"></p>

      <button class="primary-button" type="submit">
        Add virtual money ♡
      </button>
    </form>
  `;

  $("profilePage").appendChild(panel);

  $("topupForm").addEventListener("submit", async (event) => {
    event.preventDefault();

    showError("topupError", "");

    const button = $("topupForm").querySelector("button[type=submit]");

    const target = $("topupUsername").value.trim().replace(/^@/, "");

    const amount = Number($("topupAmount").value);

    if (!Number.isFinite(amount) || amount <= 0) {
      showError("topupError", "Enter an amount greater than zero.");
      return;
    }

    setBusy(button, true, "Adding money…");

    try {
      const { error } = await supabase.rpc("bloom_topup", {
        target_username: target,
        topup_amount: amount,
      });

      if (error) throw error;

      await loadCurrentUser();

      $("topupForm").reset();

      if (currentUser) {
        $("topupUsername").value = currentUser.username;
      }

      showSuccess(
        "Balance updated!",
        `${money(amount)} has been added to @${target}.`,
      );
    } catch (error) {
      showError(
        "topupError",
        error.message || "The top-up could not be completed.",
      );
    } finally {
      setBusy(button, false);
    }
  });
}

// LOGIN AND REGISTRATION
async function handleAuth(event) {
  event.preventDefault();

  showError("authError", "");

  const button = $("authSubmit");

  const email = $("email").value.trim().toLowerCase();
  const password = $("password").value;

  if (!email || !password) {
    showError("authError", "Please enter your email and password.");
    return;
  }

  if (password.length < 6) {
    showError("authError", "Your password needs at least 6 characters.");
    return;
  }

  setBusy(button, true, "Please wait…");

  try {
    if (isRegistering) {
      const name = $("fullName").value.trim();

      const username = $("username")
        .value.trim()
        .replace(/^@/, "")
        .toLowerCase();

      if (!name || !username) {
        throw new Error("Please fill in your name and username.");
      }

      if (!/^[a-z0-9._]{3,20}$/.test(username)) {
        throw new Error(
          "Username: 3–20 letters, numbers, dots or underscores.",
        );
      }

      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            full_name: name,
            username,
          },
        },
      });

      if (error) throw error;

      if (!data.session) {
        setAuthMode(false);

        showAuth(
          "Your account was created. Check your email to confirm it, then log in.",
        );

        return;
      }

      await loadCurrentUser();
    } else {
      // LOGIN: use the existing Supabase account.
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) throw error;

      if (!data.user) {
        throw new Error("Supabase did not return a user after login.");
      }

      // Login succeeded. Now load the BLOOM database data.
      await loadCurrentUser();
    }
  } catch (error) {
    console.error("BLOOM authentication error:", error);

    showError(
      "authError",
      error.message || "Something went wrong. Please try again.",
    );
  } finally {
    setBusy(button, false);
  }
}

// SWITCH LOGIN / REGISTER
$("switchAuth").addEventListener("click", () => {
  setAuthMode(!isRegistering);
});

$("authForm").addEventListener("submit", handleAuth);

// LOGOUT
$("logoutButton").addEventListener("click", async () => {
  stopLiveRefresh();

  const { error } = await supabase.auth.signOut();

  if (error) {
    console.error("BLOOM logout:", error);
  }

  currentUser = null;

  $("authForm").reset();

  setAuthMode(false);
  showAuth();
});

// NAVIGATION BUTTONS
document.querySelectorAll(".nav-item").forEach((button) => {
  button.addEventListener("click", () => {
    showPage(button.dataset.page);
  });
});

document.querySelectorAll("[data-go]").forEach((button) => {
  button.addEventListener("click", () => {
    showPage(button.dataset.go);
  });
});

// RECIPIENT SEARCH
$("recipient").addEventListener("input", () => {
  const query = $("recipient").value.trim().replace(/^@/, "");

  selectedRecipient = null;

  $("recipientResult").classList.add("hidden");

  if (lookupTimer) {
    clearTimeout(lookupTimer);
  }

  if (!query) return;

  lookupTimer = setTimeout(async () => {
    try {
      const { data, error } = await supabase.rpc("bloom_find_user", {
        search_query: query,
      });

      if (error) throw error;

      const found = Array.isArray(data) ? data[0] : data;

      if (found && found.id !== currentUser?.id) {
        selectedRecipient = found;

        $("recipientResult").textContent =
          `♡ Recipient found: ${found.full_name || found.username} (@${found.username})`;

        $("recipientResult").classList.remove("hidden");
      }
    } catch (error) {
      console.error("Recipient lookup:", error);
    }
  }, 300);
});

// TRANSFERS
$("paymentForm").addEventListener("submit", async (event) => {
  event.preventDefault();

  showError("paymentError", "");

  const amount = Number($("paymentAmount").value);
  const note = $("paymentNote").value.trim();

  if (!selectedRecipient) {
    showError(
      "paymentError",
      "Please enter a valid BLOOM username or account number.",
    );
    return;
  }

  if (!Number.isFinite(amount) || amount <= 0) {
    showError("paymentError", "Please enter a valid amount.");
    return;
  }

  const button = $("paymentForm").querySelector("button[type=submit]");

  setBusy(button, true, "Sending…");

  try {
    const { error } = await supabase.rpc("bloom_transfer", {
      recipient_username: selectedRecipient.username,
      transfer_amount: amount,
      transfer_note: note || null,
    });

    if (error) throw error;

    const recipientName =
      selectedRecipient.full_name || selectedRecipient.username;

    await loadCurrentUser();

    $("paymentForm").reset();

    selectedRecipient = null;

    $("recipientResult").classList.add("hidden");

    showSuccess(
      "Payment sent!",
      `${money(amount)} has been sent to ${recipientName}. A little something from you!`,
    );
  } catch (error) {
    showError(
      "paymentError",
      error.message || "The payment could not be completed.",
    );
  } finally {
    setBusy(button, false);
  }
});

// NOTIFICATION BUTTON
$("notificationButton").addEventListener("click", async () => {
  $("notificationPanel").classList.toggle("hidden");

  if (!currentUser) return;

  const { error } = await supabase
    .from("notifications")
    .update({
      read_at: new Date().toISOString(),
    })
    .eq("user_id", currentUser.id)
    .is("read_at", null);

  if (error) {
    console.error("BLOOM notifications:", error);
    return;
  }

  await loadCurrentUser();
});

$("closeNotifications").addEventListener("click", () => {
  $("notificationPanel").classList.add("hidden");
});

// MODALS
$("closeSuccess").addEventListener("click", () => {
  $("successModal").classList.add("hidden");
});

$("successOkay").addEventListener("click", () => {
  $("successModal").classList.add("hidden");
});

$("closeGift").addEventListener("click", () => {
  $("giftModal").classList.add("hidden");
});

$("giftOkay").addEventListener("click", () => {
  $("giftModal").classList.add("hidden");
});

// COPY ACCOUNT NUMBER
$("copyAccount").addEventListener("click", async () => {
  if (!currentUser) return;

  try {
    await navigator.clipboard.writeText(currentUser.accountNumber);

    $("copyAccount").textContent = "Copied! ♡";
  } catch {
    $("copyAccount").textContent = currentUser.accountNumber;
  }
});

// START APPLICATION IN LOGIN MODE
setAuthMode(false);

// AUTH STATE
supabase.auth.onAuthStateChange((event) => {
  if (event === "SIGNED_OUT") {
    stopLiveRefresh();
    currentUser = null;
    showAuth();
  }
});

// CHECK EXISTING SESSION
loadCurrentUser().catch((error) => {
  console.error("BLOOM startup:", error);

  showAuth(
    "Your login or account data could not be loaded: " +
      (error.message || "Unknown error"),
  );
});
