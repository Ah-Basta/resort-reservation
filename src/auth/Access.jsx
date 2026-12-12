import { useEffect, useId, useRef, useState } from "react";
import { apiGet, apiPost, getSession } from "./api";
import {
  Field,
  Layout,
  Notice,
  PageHeading,
  ThemeControl,
  WorkspaceAccountControls,
  useConfirmation,
} from "../shared/UI";
import { formatDate } from "../shared/Store";
import PhoneNumberField from "../shared/PhoneNumberField";
import { formatInternationalPhone } from "../shared/phone";
import StaffDashboard from "../staff/Staff";
import ManagerDashboard from "../manager/Manager";
import TeamMessenger from "../shared/TeamMessenger";

function splitAccountName(fullName) {
  const [firstName = "", ...lastNameParts] = fullName.trim().split(/\s+/);
  return {
    first_name: firstName,
    last_name: lastNameParts.join(" "),
  };
}

function formatAuditDetails(details) {
  if (!details || typeof details !== "object") return "";

  function formatEntries(values, prefix = "") {
    return Object.entries(values).flatMap(([key, value]) => {
      const label = [prefix, key.replaceAll("_", " ")].filter(Boolean).join(" ");
      if (Array.isArray(value)) {
        return [`${label}: ${value.map(String).join(", ") || "none"}`];
      }
      if (value && typeof value === "object") {
        return formatEntries(value, label);
      }
      return [`${label}: ${String(value)}`];
    });
  }

  return formatEntries(details).join(" · ");
}

function loadTurnstile() {
  if (window.turnstile) return Promise.resolve();
  if (window.turnstileScriptPromise) return window.turnstileScriptPromise;

  window.turnstileScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src =
      "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      window.turnstileScriptPromise = null;
      reject(new Error("The security check could not be loaded."));
    };
    document.head.appendChild(script);
  });

  return window.turnstileScriptPromise;
}

function PortalFrame({
  title,
  children,
  showBack = true,
  wide = false,
  accountActions,
  showThemeControl = true,
  workspaceRole,
  accountName,
  accountRole,
  onSignOut,
  onAccountSettings,
  active,
  onNavigate,
  backLink = false,
  showTeamMessenger = false,
}) {
  if (workspaceRole) {
    return (
      <Layout
        role={workspaceRole}
        active={active}
        onNavigate={onNavigate}
        accountName={accountName}
        accountRole={accountRole}
        onSignOut={onSignOut}
        onAccountSettings={onAccountSettings}
        backLink={backLink}
      >
        {title && <PageHeading title={title} />}
        {children}
        {showTeamMessenger && <TeamMessenger />}
      </Layout>
    );
  }

  return (
    <main className={`portal-frame${wide ? " management-portal-frame" : ""}`}>
      {(accountActions || showThemeControl) && (
        <div className="portal-account-actions">
          {accountActions || <ThemeControl />}
        </div>
      )}
      {showBack && (
        <a
          className="portal-back button secondary"
          href="#/guest"
          aria-label="Back to accommodations"
          title="Back to accommodations"
        >
          ←
        </a>
      )}
      {title && <PageHeading title={title} />}
      {children}
      {showTeamMessenger && <TeamMessenger />}
    </main>
  );
}

function PasswordField({ label, value, onChange, autoComplete, minLength, maxLength, required = true }) {
  const [visible, setVisible] = useState(false);

  return (
    <Field label={label} className="password-field">
      {(id) => (
        <span className="password-control">
          <input
            id={id}
            type={visible ? "text" : "password"}
            autoComplete={autoComplete}
            value={value}
            minLength={minLength}
            maxLength={maxLength}
            required={required}
            onChange={onChange}
          />
          <button
            className="password-toggle"
            type="button"
            aria-label={visible ? "Hide password" : "Show password"}
            aria-pressed={visible}
            onClick={() => setVisible((current) => !current)}
          >
            {visible ? "Hide" : "Show"}
          </button>
        </span>
      )}
    </Field>
  );
}

export function GuestRegistration() {
  const [verificationSettings, setVerificationSettings] = useState(null);
  const [mode, setMode] = useState("register");
  const [form, setForm] = useState({
    first_name: "",
    last_name: "",
    email: "",
    phone: "",
    password: "",
    confirm_password: "",
  });
  const [verificationEmail, setVerificationEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    getSession()
      .then((settings) => {
        setVerificationSettings(settings);
      })
      .catch((problem) => setError(problem.message));
  }, []);

  async function register(event) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (form.password !== form.confirm_password) {
      setError("The passwords do not match.");
      return;
    }
    try {
      const response = await apiPost("auth/register", {
        first_name: form.first_name,
        last_name: form.last_name,
        email: form.email,
        phone: form.phone,
        password: form.password,
      });
      setForm((current) => ({
        ...current,
        password: "",
        confirm_password: "",
      }));
      if (response.verification_required) {
        setVerificationEmail(form.email);
        setMode("verify");
      } else {
        setMode("complete");
      }
      setNotice(response.message);
    } catch (problem) {
      setError(problem.message);
    }
  }

  async function resendCode(event) {
    event?.preventDefault();
    setError("");
    setNotice("");
    try {
      const response = await apiPost("auth/resend-verification", {
        email: verificationEmail || form.email,
      });
      setVerificationEmail(verificationEmail || form.email);
      setMode("verify");
      setNotice(response.message);
    } catch (problem) {
      setError(problem.message);
    }
  }

  async function verifyEmail(event) {
    event.preventDefault();
    setError("");
    setNotice("");
    try {
      const response = await apiPost("auth/verify-email", {
        email: verificationEmail,
        code,
      });
      setMode("complete");
      setNotice(response.message);
    } catch (problem) {
      setError(problem.message);
    }
  }

  return (
    <PortalFrame title="Create an account">
      <section className="panel auth-panel">
        {error && <Notice error>{error}</Notice>}
        {notice && <Notice>{notice}</Notice>}
        {verificationSettings === null ? (
          <p>Checking sign-up settings…</p>
        ) : verificationSettings.email_verification_enabled &&
          !verificationSettings.email_verification_configured ? (
          <p>
            Guest sign-up is temporarily unavailable because email verification
            is enabled but email delivery has not been configured.
          </p>
        ) : mode === "register" ? (
          <>
            {verificationSettings.email_verification_enabled ? (
              <p>
                Enter your details. We’ll email a six-digit code to verify your
                address before activating the account.
              </p>
            ) : (
              <Notice>
                Email verification is temporarily disabled. You can sign up
                now; email verification can be enabled later in the server
                settings.
              </Notice>
            )}
            <form className="stack" onSubmit={register}>
              <div className="name-fields">
                <Field label="First name">
                  {(id) => (
                    <input
                      id={id}
                      autoComplete="given-name"
                      maxLength="75"
                      required
                      value={form.first_name}
                      onChange={(event) =>
                        setForm({ ...form, first_name: event.target.value })
                      }
                    />
                  )}
                </Field>
                <Field label="Last name">
                  {(id) => (
                    <input
                      id={id}
                      autoComplete="family-name"
                      maxLength="75"
                      required
                      value={form.last_name}
                      onChange={(event) =>
                        setForm({ ...form, last_name: event.target.value })
                      }
                    />
                  )}
                </Field>
              </div>
              <Field label="Email address">
                {(id) => (
                  <input
                    id={id}
                    type="email"
                    autoComplete="email"
                    maxLength="190"
                    required
                    value={form.email}
                    onChange={(event) =>
                      setForm({ ...form, email: event.target.value })
                    }
                  />
                )}
              </Field>
              <PhoneNumberField
                label="Contact phone"
                value={form.phone}
                onChange={(phone) => setForm((current) => ({ ...current, phone }))}
              />
              <PasswordField
                label="Password (at least 12 characters)"
                autoComplete="new-password"
                minLength="12"
                maxLength="72"
                value={form.password}
                onChange={(event) =>
                  setForm({ ...form, password: event.target.value })
                }
              />
              <PasswordField
                label="Confirm password"
                autoComplete="new-password"
                minLength="12"
                maxLength="72"
                value={form.confirm_password}
                onChange={(event) =>
                  setForm({ ...form, confirm_password: event.target.value })
                }
              />
              <button className="button" type="submit">
                {verificationSettings.email_verification_enabled
                  ? "Create account and send code"
                  : "Sign Up"}
              </button>
            </form>
            {verificationSettings.email_verification_enabled && (
            <div className="section-gap">
              <h3>Already signed up?</h3>
              <form className="inline-form" onSubmit={resendCode}>
                <Field label="Account email">
                  {(id) => (
                    <input
                      id={id}
                      type="email"
                      autoComplete="email"
                      required
                      value={form.email}
                      onChange={(event) =>
                        setForm({ ...form, email: event.target.value })
                      }
                    />
                  )}
                </Field>
                <button className="button secondary" type="submit">
                  Resend verification code
                </button>
              </form>
            </div>
            )}
          </>
        ) : mode === "verify" ? (
          <>
            <p>
              Enter the six-digit code sent to <strong>{verificationEmail}</strong>.
              The code expires after 15 minutes.
            </p>
            <form className="stack" onSubmit={verifyEmail}>
              <Field label="Six-digit verification code">
                {(id) => (
                  <input
                    id={id}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength="6"
                    required
                    value={code}
                    onChange={(event) =>
                      setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
                    }
                  />
                )}
              </Field>
              <button className="button" type="submit">
                Verify email
              </button>
              <button
                className="button secondary"
                type="button"
                onClick={resendCode}
              >
                Resend code
              </button>
            </form>
          </>
        ) : (
          <p>Your account is ready. Sign in with your email and password.</p>
        )}
        <p className="hint auth-note">
          Already have an account?{" "}
          <a href="#/sign-in">Sign in</a>.
        </p>
      </section>
    </PortalFrame>
  );
}

function PasswordChange({ onChanged, compact = false }) {
  const confirmAction = useConfirmation();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function submit(event) {
    event.preventDefault();
    setError("");
    if (newPassword !== confirmPassword) {
      setError("The new passwords do not match.");
      return;
    }
    if (!await confirmAction("Update your password?")) return;

    try {
      const response = await apiPost("auth/change-password", {
        current_password: currentPassword,
        new_password: newPassword,
      });
      onChanged(response.user);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setNotice("Your password has been updated.");
    } catch (problem) {
      setError(problem.message);
    }
  }

  const form = (
    <>
      {error && <Notice error>{error}</Notice>}
      {notice && <Notice>{notice}</Notice>}
      <form className="stack" onSubmit={submit}>
        <PasswordField
          label="Current password"
          autoComplete="current-password"
          value={currentPassword}
          onChange={(event) => setCurrentPassword(event.target.value)}
        />
        <PasswordField
          label="New password (at least 12 characters)"
          autoComplete="new-password"
          minLength="12"
          maxLength="72"
          value={newPassword}
          onChange={(event) => setNewPassword(event.target.value)}
        />
        <PasswordField
          label="Confirm new password"
          autoComplete="new-password"
          minLength="12"
          maxLength="72"
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
        />
        <button className="button" type="submit">
          Update password
        </button>
      </form>
    </>
  );

  return compact ? (
    <div className="account-password-change">
      <h4>Change password</h4>
      {form}
    </div>
  ) : (
    <section className="panel auth-panel">
      <h2>Change password</h2>
      {form}
    </section>
  );
}

function PersonalInformationForm({ user, onUserUpdated }) {
  const confirmAction = useConfirmation();
  const nameParts = user.full_name.trim().split(/\s+/).filter(Boolean);
  const [form, setForm] = useState({
    first_name: nameParts[0] || "",
    last_name: nameParts.slice(1).join(" "),
    phone: user.phone || "",
  });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function saveProfile(event) {
    event.preventDefault();
    if (!await confirmAction("Save these changes to your personal information?")) {
      return;
    }
    setError("");
    setNotice("");
    try {
      const response = await apiPost("auth/update-profile", form);
      onUserUpdated(response.user);
      setNotice(response.message);
    } catch (problem) {
      setError(problem.message);
    }
  }

  return (
    <section className="panel auth-panel">
      <h2>Personal information</h2>
      {error && <Notice error>{error}</Notice>}
      {notice && <Notice>{notice}</Notice>}
      <form className="stack" onSubmit={saveProfile}>
        <div className="name-fields">
          <Field label="First name">
            {(id) => (
              <input
                id={id}
                autoComplete="given-name"
                maxLength="75"
                required
                value={form.first_name}
                onChange={(event) =>
                  setForm({ ...form, first_name: event.target.value })
                }
              />
            )}
          </Field>
          <Field label="Last name">
            {(id) => (
              <input
                id={id}
                autoComplete="family-name"
                maxLength="75"
                value={form.last_name}
                onChange={(event) =>
                  setForm({ ...form, last_name: event.target.value })
                }
              />
            )}
          </Field>
        </div>
        <Field label="Email address">
          {(id) => (
            <input id={id} type="email" value={user.email} readOnly />
          )}
        </Field>
        <PhoneNumberField
          label="Contact phone"
          value={form.phone}
          onChange={(phone) => setForm((current) => ({ ...current, phone }))}
        />
        <button className="button" type="submit">
          Save personal information
        </button>
      </form>
    </section>
  );
}

function GuestAccountSettings({ user, onUserUpdated }) {
  return (
    <div className="guest-account-settings">
      <PersonalInformationForm user={user} onUserUpdated={onUserUpdated} />
      <PasswordChange onChanged={onUserUpdated} />
    </div>
  );
}

function AdminAccountSettings({ user, onUserUpdated }) {
  return (
    <>
      <PageHeading
        title="Account settings"
        subtitle="Manage your personal information and password."
      />
      <div className="guest-account-settings">
        <PersonalInformationForm user={user} onUserUpdated={onUserUpdated} />
        <PasswordChange onChanged={onUserUpdated} />
      </div>
    </>
  );
}

function LoginForm({ role, onLogin, turnstileSiteKey }) {
  const [identity, setIdentity] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState("");
  const [retryAfter, setRetryAfter] = useState(0);
  const [captchaRequired, setCaptchaRequired] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");
  const captchaContainer = useRef(null);
  const captchaWidget = useRef(null);

  useEffect(() => {
    if (!captchaRequired || !turnstileSiteKey) return undefined;

    let cancelled = false;
    loadTurnstile()
      .then(() => {
        if (cancelled || !captchaContainer.current) return;
        captchaWidget.current = window.turnstile.render(
          captchaContainer.current,
          {
            sitekey: turnstileSiteKey,
            callback: (token) => setCaptchaToken(token),
            "expired-callback": () => setCaptchaToken(""),
            "error-callback": () => {
              setCaptchaToken("");
              setError("The security check failed to load. Refresh and try again.");
            },
          }
        );
      })
      .catch((problem) => setError(problem.message));

    return () => {
      cancelled = true;
      if (captchaWidget.current !== null && window.turnstile) {
        window.turnstile.remove(captchaWidget.current);
        captchaWidget.current = null;
      }
    };
  }, [captchaRequired, turnstileSiteKey]);

  useEffect(() => {
    if (retryAfter <= 0) return undefined;
    const timer = window.setTimeout(
      () => setRetryAfter((remaining) => Math.max(0, remaining - 1)),
      1000
    );
    return () => window.clearTimeout(timer);
  }, [retryAfter]);

  async function submit(event) {
    event.preventDefault();
    setError("");
    setRetryAfter(0);

    try {
      const response = await apiPost("auth/login", {
        identity,
        password,
        role,
        ...(captchaToken ? { captcha_token: captchaToken } : {}),
      });
      onLogin(response.user);
    } catch (problem) {
      setError(problem.message);
      setRetryAfter(problem.retryAfter || 0);
      setCaptchaRequired(problem.extraCheckRequired && Boolean(turnstileSiteKey));
    } finally {
      setCaptchaToken("");
      if (captchaWidget.current !== null && window.turnstile) {
        window.turnstile.reset(captchaWidget.current);
      }
    }
  }

  return (
    <section className="panel auth-panel">
      {role !== "any" && (
        <p>
            {role === "guest"
              ? "Sign in to your account. Email verification may be required based on the current sign-up settings."
              : role === "manager"
                ? "Manager accounts are created during setup or by an existing manager."
            : role === "system_admin"
              ? "System administrator accounts are created through the secure setup command."
            : "Staff accounts are created and authorized by a manager."}
        </p>
      )}
      {error && <Notice error>{error}</Notice>}
      {retryAfter > 0 && (
        <p className="hint" role="status">
          Try again in {retryAfter} second{retryAfter === 1 ? "" : "s"}.
        </p>
      )}
      {captchaRequired && turnstileSiteKey && (
        <div className="turnstile-check">
          <p>Complete the security check to continue signing in.</p>
          <div ref={captchaContainer} />
        </div>
      )}
      <form className="stack" onSubmit={submit}>
        <Field label="Email or mobile number">
          {(id) => (
            <input
              id={id}
              autoComplete="username"
              value={identity}
              required
              onChange={(event) => setIdentity(event.target.value)}
            />
          )}
        </Field>
        <Field label="Password" className="password-field">
          {(id) => (
            <span className="password-control">
              <input
                id={id}
                type={passwordVisible ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                required
                onChange={(event) => setPassword(event.target.value)}
              />
              <button
                className="password-toggle"
                type="button"
                aria-label={passwordVisible ? "Hide password" : "Show password"}
                aria-pressed={passwordVisible}
                onClick={() => setPasswordVisible((visible) => !visible)}
              >
                {passwordVisible ? "Hide" : "Show"}
              </button>
            </span>
          )}
        </Field>
        <button
          className="button"
          type="submit"
          disabled={
            retryAfter > 0 || (captchaRequired && !captchaToken)
          }
        >
          Sign in
        </button>
      </form>
      {role === "guest" || role === "any" ? (
        <p className="hint auth-note">
          Need an account?{" "}
          <a href="#/guest-register">Sign up</a>
        </p>
      ) : null}
    </section>
  );
}

function ManagerStaffPanel({
  isSystemAdmin = false,
  section = "manage",
  currentUserId,
  onCurrentUserUpdated,
}) {
  const confirmAction = useConfirmation();
  const blockedEmailInputId = useId();
  const [emailSuggestionsOpen, setEmailSuggestionsOpen] = useState(false);
  const emailSuggestionControlRef = useRef(null);
  const [accounts, setAccounts] = useState([]);
  const [accountFilter, setAccountFilter] = useState("all");
  const [accountQuery, setAccountQuery] = useState("");
  const [selectedAccountId, setSelectedAccountId] = useState(null);
  const [addingAccount, setAddingAccount] = useState(true);
  const [showBlockedEmails, setShowBlockedEmails] = useState(false);
  const [editingAccount, setEditingAccount] = useState(false);
  const [accountEditForm, setAccountEditForm] = useState({
    first_name: "",
    last_name: "",
    email: "",
    phone: "",
  });
  const [removeBlockIdentifiers, setRemoveBlockIdentifiers] = useState(false);
  const [removeReason, setRemoveReason] = useState("");
  const [blocks, setBlocks] = useState([]);
  const [blockForm, setBlockForm] = useState({
    identifier_type: "email",
    identifier_value: "",
    reason: "",
  });
  const [form, setForm] = useState({
    role: "staff",
    first_name: "",
    last_name: "",
    email: "",
    phone: "",
  });
  const [temporaryPassword, setTemporaryPassword] = useState("");
  const [resetTemporaryPassword, setResetTemporaryPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [securityEvents, setSecurityEvents] = useState([]);
  const [securityEventsError, setSecurityEventsError] = useState("");
  const [loginActivity, setLoginActivity] = useState([]);
  const [loginAttempts, setLoginAttempts] = useState([]);
  const [loginActivityError, setLoginActivityError] = useState("");
  const [blocksError, setBlocksError] = useState("");
  const [auditEntries, setAuditEntries] = useState([]);
  const [auditError, setAuditError] = useState("");

  useEffect(() => {
    if (!emailSuggestionsOpen) return undefined;

    function closeEmailSuggestions(event) {
      if (!emailSuggestionControlRef.current?.contains(event.target)) {
        setEmailSuggestionsOpen(false);
      }
    }

    document.addEventListener("pointerdown", closeEmailSuggestions);
    return () => document.removeEventListener("pointerdown", closeEmailSuggestions);
  }, [emailSuggestionsOpen]);

  async function refreshStaff() {
    const [
      accountResult,
      securityResult,
      loginActivityResult,
      blockResult,
      auditResult,
    ] = await Promise.allSettled([
      apiGet("manager/accounts"),
      apiGet("manager/security-events"),
      apiGet("manager/login-activity"),
      apiGet("manager/blocked-identifiers"),
      apiGet("manager/audit-log"),
    ]);
    if (accountResult.status === "rejected") {
      throw accountResult.reason;
    }

    setAccounts(accountResult.value.accounts);
    if (blockResult.status === "fulfilled") {
      setBlocks(blockResult.value.blocks);
      setBlocksError("");
    } else {
      setBlocksError(blockResult.reason.message);
    }
    if (auditResult.status === "fulfilled") {
      setAuditEntries(auditResult.value.entries);
      setAuditError("");
    } else {
      setAuditError(auditResult.reason.message);
    }
    if (securityResult.status === "fulfilled") {
      setSecurityEvents(securityResult.value.events);
      setSecurityEventsError("");
    } else {
      setSecurityEventsError(securityResult.reason.message);
    }
    if (loginActivityResult.status === "fulfilled") {
      setLoginActivity(loginActivityResult.value.logins);
      setLoginAttempts(loginActivityResult.value.attempts);
      setLoginActivityError("");
    } else {
      setLoginActivityError(loginActivityResult.reason.message);
    }
  }

  useEffect(() => {
    refreshStaff().catch((problem) => setError(problem.message));
  }, []);

  async function addStaff(event) {
    event.preventDefault();
    setError("");
    setNotice("");
    setTemporaryPassword("");
    const fullName = `${form.first_name.trim()} ${form.last_name.trim()}`.trim();
    const confirmed = await confirmAction(
      `Create a new ${form.role} account for ${fullName} (${form.email})?`
    );
    if (!confirmed) return;

    try {
      const endpoint =
        form.role === "manager" ? "manager/managers" : "manager/staff";
      const response = await apiPost(endpoint, { ...form, confirm: true });
      setTemporaryPassword(response.temporary_password);
      setNotice(response.message);
      setForm({
        role: form.role,
        first_name: "",
        last_name: "",
        email: "",
        phone: "",
      });
      await refreshStaff();
    } catch (problem) {
      setError(problem.message);
    }
  }

  async function suspendStaff(id) {
    const account = accounts.find((item) => item.id === id);
    if (!account || !await confirmAction(`Suspend access for ${account.full_name}?`)) {
      return;
    }
    setError("");
    setNotice("");
    try {
      await apiPost(`manager/accounts/${id}/suspend`, { confirm: true });
      setNotice("Account access has been suspended.");
      await refreshStaff();
    } catch (problem) {
      setError(problem.message);
    }
  }

  function beginEditAccount(account) {
    const name = splitAccountName(account.full_name);
    setAccountEditForm({
      ...name,
      email: account.email,
      phone: account.phone,
    });
    setEditingAccount(true);
    setError("");
    setNotice("");
  }

  async function saveAccountChanges(event) {
    event.preventDefault();
    if (
      !selectedAccount ||
      !await confirmAction(
        `Save these changes to ${selectedAccount.full_name}'s account?`
      )
    ) {
      return;
    }
    setError("");
    setNotice("");
    try {
      const result = await apiPost(
        `manager/accounts/${selectedAccount.id}/update`,
        { ...accountEditForm, confirm: true }
      );
      setNotice(result.message);
      setEditingAccount(false);
      await refreshStaff();
    } catch (problem) {
      setError(problem.message);
    }
  }

  async function removeAccount() {
    if (!selectedAccount) return;
    const action = removeBlockIdentifiers
      ? `Remove ${selectedAccount.full_name} and block their email and phone from future sign-ups?`
      : `Remove ${selectedAccount.full_name}? Historical reservation records will be preserved.`;
    if (!await confirmAction(action)) return;
    if (
      removeBlockIdentifiers &&
      !await confirmAction("This will permanently block both identifiers until a manager removes those blocks. Continue?")
    ) {
      return;
    }
    setError("");
    setNotice("");
    try {
      const result = await apiPost(
        `manager/accounts/${selectedAccount.id}/remove`,
        {
          confirm: true,
          block_identifiers: removeBlockIdentifiers,
          reason: removeReason,
        }
      );
      setNotice(result.message);
      setSelectedAccountId(null);
      setEditingAccount(false);
      setRemoveBlockIdentifiers(false);
      setRemoveReason("");
      await refreshStaff();
    } catch (problem) {
      setError(problem.message);
    }
  }

  async function activateAccount(account) {
    if (!await confirmAction(`Restore access for ${account.full_name}?`)) return;
    setError("");
    setNotice("");
    try {
      const result = await apiPost(
        `manager/accounts/${account.id}/activate`,
        { confirm: true }
      );
      setNotice(result.message);
      await refreshStaff();
    } catch (problem) {
      setError(problem.message);
    }
  }

  async function resetAccountPassword(account) {
    if (!await confirmAction(
      `Generate a temporary password for ${account.full_name}? They will need to change it after signing in.`
    )) {
      return;
    }
    setError("");
    setNotice("");
    setResetTemporaryPassword("");
    try {
      const result = await apiPost(
        `manager/accounts/${account.id}/reset-password`,
        { confirm: true }
      );
      setResetTemporaryPassword(result.temporary_password);
      setNotice(result.message);
      await refreshStaff();
    } catch (problem) {
      setError(problem.message);
    }
  }

  async function addBlockedIdentifier(event) {
    event.preventDefault();
    if (
      !await confirmAction(
        `Block ${blockForm.identifier_value} from future sign-ups?`
      )
    ) {
      return;
    }
    setError("");
    setNotice("");
    try {
      const result = await apiPost("manager/blocked-identifiers", {
        ...blockForm,
        confirm: true,
      });
      setNotice(result.message);
      setBlockForm({
        identifier_type: blockForm.identifier_type,
        identifier_value: "",
        reason: "",
      });
      await refreshStaff();
    } catch (problem) {
      setError(problem.message);
    }
  }

  async function removeBlockedIdentifier(block) {
    if (
      !await confirmAction(
        `Remove the block on ${block.identifier_value}? It may be used for a new sign-up.`
      )
    ) {
      return;
    }
    setError("");
    setNotice("");
    try {
      const result = await apiPost(
        `manager/blocked-identifiers/${block.id}/remove`,
        { confirm: true }
      );
      setNotice(result.message);
      await refreshStaff();
    } catch (problem) {
      setError(problem.message);
    }
  }

  const emailQuery = blockForm.identifier_value.trim().toLowerCase();
  const registeredEmailSuggestions = accounts
    .filter((account) =>
      account.email &&
      (!emailQuery || account.email.toLowerCase().startsWith(emailQuery))
    )
    .slice(0, 8);
  const blockedEmails = blocks.filter((block) => block.identifier_type === "email");
  const blockedEmailQuery = accountQuery.trim().toLowerCase();
  const filteredBlockedEmails = blockedEmails.filter((block) =>
    `${block.identifier_value} ${block.reason}`.toLowerCase().includes(blockedEmailQuery)
  );
  const filteredAccounts = accounts.filter((account) => {
    const categoryMatches =
      accountFilter === "all" || account.role === accountFilter;
    const query = accountQuery.trim().toLowerCase();
    const queryMatches =
      !query ||
      [account.full_name, account.email, account.phone]
        .join(" ")
        .toLowerCase()
        .includes(query);
    return categoryMatches && queryMatches;
  });
  const selectedAccount = accounts.find(
    (account) => account.id === selectedAccountId
  );
  const featuredLoginCooldown = securityEvents.find((event) =>
    String(event.severity).toLowerCase() === "high" &&
    String(event.event_type).toLowerCase().replaceAll("_", " ").includes("login cooldown")
  );
  const remainingSecurityEvents = securityEvents.filter(
    (event) => event !== featuredLoginCooldown
  );

  return (
    <>
      {section === "reports" && <section className="panel auth-panel login-activity-grid management-report-panel">
        <div className="login-activity-column">
          <h2>Successful logins · last 24 hours</h2>
          {loginActivityError ? (
            <Notice error>{loginActivityError}</Notice>
          ) : loginActivity.length === 0 ? (
            <p>No successful logins recorded in the last 24 hours.</p>
          ) : (
            <div className="staff-list report-activity-list">
              {loginActivity.map((login, index) => (
                <article
                  className="staff-list-row"
                  key={`${login.identity}-${login.attempted_at}-${index}`}
                >
                  <div>
                    <strong>{login.identity}</strong>
                    <span>IP address: {login.ip_address}</span>
                    <small>{login.attempted_at}</small>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
        <div className="login-activity-column">
          <h2>Recent account and manager changes</h2>
          {auditError ? (
            <Notice error>{auditError}</Notice>
          ) : auditEntries.length === 0 ? (
            <p className="empty">No account changes recorded yet.</p>
          ) : (
            <div className="staff-list report-activity-list">
              {auditEntries.map((entry, index) => (
                <article
                  className="staff-list-row"
                  key={`${entry.action}-${entry.entity_id}-${entry.created_at}-${index}`}
                >
                  <div>
                    <strong>{entry.action.replaceAll("_", " ")}</strong>
                    <span>
                      {entry.entity_type}
                      {entry.entity_id ? ` #${entry.entity_id}` : ""}
                      {" · "}
                      {entry.actor_name || "Former account"}
                      {entry.target_name ? ` changed ${entry.target_name}` : ""}
                    </span>
                    {formatAuditDetails(entry.details) && (
                      <span>{formatAuditDetails(entry.details)}</span>
                    )}
                    <small>{entry.created_at}</small>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
        <div className="login-activity-column login-activity-suspicious">
          <h2>Failed and suspicious attempts · last 24 hours</h2>
          {securityEventsError && <Notice error>{securityEventsError}</Notice>}
          {featuredLoginCooldown && (
            <article className="featured-login-cooldown" role="status">
              <strong>High · Login cooldown</strong>
              <span>
                IP address: {featuredLoginCooldown.ip_address} · {featuredLoginCooldown.details?.failed_attempts ?? 0} failed attempts
              </span>
              <small>
                {featuredLoginCooldown.occurrences} blocked/throttled requests · latest {featuredLoginCooldown.last_seen_at}
              </small>
            </article>
          )}
          <div className="report-suspicious-scroll">
            {remainingSecurityEvents.length > 0 && (
              <div className="staff-list">
                {remainingSecurityEvents.map((event) => (
                  <article
                    className="staff-list-row"
                    key={`${event.event_type}-${event.first_seen_at}`}
                  >
                    <div>
                      <strong>{event.severity} · {event.event_type.replaceAll("_", " ")}</strong>
                      <span>
                        IP address: {event.ip_address} · {event.details?.failed_attempts ?? 0} failed attempts
                        {event.details?.distinct_identities
                          ? ` · ${event.details.distinct_identities} account identifiers`
                          : ""}
                      </span>
                      <small>
                        {event.occurrences} blocked/throttled requests · latest {event.last_seen_at}
                      </small>
                    </div>
                  </article>
                ))}
              </div>
            )}
            {loginActivityError ? (
              <Notice error>{loginActivityError}</Notice>
            ) : loginAttempts.length > 0 ? (
              <div className="staff-list">
                {loginAttempts.map((attempt, index) => (
                  <article
                    className="staff-list-row"
                    key={`${attempt.identity}-${attempt.attempted_at}-${index}`}
                  >
                    <div>
                      <strong>{attempt.identity}</strong>
                      <span>
                        IP address: {attempt.ip_address} · {attempt.decision}
                        {Number(attempt.risk_score) > 0
                          ? ` · risk score ${attempt.risk_score}`
                          : ""}
                      </span>
                      <small>
                        {attempt.locked_until
                          ? `IP cooldown until ${attempt.locked_until}`
                          : `${attempt.failure_count || 1} recent failures`}
                        {" · "}
                        {attempt.attempted_at}
                      </small>
                    </div>
                  </article>
                ))}
              </div>
            ) : remainingSecurityEvents.length === 0 && !featuredLoginCooldown ? (
              <p>No failed or suspicious attempts in the last 24 hours.</p>
            ) : null}
          </div>
        </div>
      </section>}

      {section === "accounts" && <section className="panel auth-panel account-directory-panel">
        <div className="section-title">
          <div>
            <h2>Account directory</h2>
          </div>
          {!showBlockedEmails && (
            <button
              className="button small"
              type="button"
              onClick={() => {
                setAddingAccount(true);
                setSelectedAccountId(null);
                setError("");
                setNotice("");
                setTemporaryPassword("");
                setResetTemporaryPassword("");
              }}
            >
              Add account
            </button>
          )}
        </div>
        {error && <Notice error>{error}</Notice>}
        {notice && <Notice>{notice}</Notice>}
        <div className="account-workspace">
          <aside className="account-sidebar" aria-label="Account categories">
            {[
              ["all", "All accounts"],
              ["guest", "Guests"],
              ["staff", "Staff"],
              ["manager", "Managers"],
              ["system_admin", "System admins"],
            ].map(([filter, label]) => (
              <button
                className={`account-category${!showBlockedEmails && accountFilter === filter ? " active" : ""}`}
                type="button"
                key={filter}
                aria-pressed={!showBlockedEmails && accountFilter === filter}
                onClick={() => {
                  setShowBlockedEmails(false);
                  setAccountFilter(filter);
                  setAccountQuery("");
                }}
              >
                <span>{label}</span>
                <span>
                  {filter === "all"
                    ? accounts.length
                    : accounts.filter((account) => account.role === filter).length}
                </span>
              </button>
            ))}
            <button
              className={`account-category account-blocked-toggle${showBlockedEmails ? " active" : ""}`}
              type="button"
              aria-pressed={showBlockedEmails}
              onClick={() => {
                setShowBlockedEmails(true);
                setAccountQuery("");
                setEmailSuggestionsOpen(false);
              }}
            >
              <span>Blocked emails</span>
              <span>{blockedEmails.length}</span>
            </button>
          </aside>
          <div className="account-list-pane">
            <Field label={showBlockedEmails ? "Search blocked emails" : "Search accounts"}>
              {(id) => (
                <input
                  id={id}
                  type="search"
                  placeholder={showBlockedEmails ? "Email or reason" : "Name, email, or phone"}
                  value={accountQuery}
                  onChange={(event) => setAccountQuery(event.target.value)}
                />
              )}
            </Field>
            {showBlockedEmails ? (
              <>
                {blocksError && <Notice error>{blocksError}</Notice>}
                {filteredBlockedEmails.length === 0 ? (
                  <p className="empty">
                    {blockedEmails.length === 0
                      ? "No blocked emails."
                      : "No blocked emails match this search."}
                  </p>
                ) : (
                  <div className="staff-list account-blocked-list">
                    {filteredBlockedEmails.map((block) => (
                      <article className="staff-list-row" key={block.id}>
                        <div>
                          <strong>{block.identifier_value}</strong>
                          <span>{block.reason}</span>
                          <small>Blocked {block.created_at}</small>
                        </div>
                        <button
                          className="button secondary small"
                          type="button"
                          onClick={() => removeBlockedIdentifier(block)}
                        >
                          Unblock
                        </button>
                      </article>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <>
                {filteredAccounts.length === 0 ? (
                  <p className="empty">No accounts match this view.</p>
                ) : (
                  <div className="account-list">
                    {filteredAccounts.map((account) => (
                      <button
                        className={`account-list-item${selectedAccountId === account.id && !addingAccount ? " selected" : ""}`}
                        type="button"
                        key={account.id}
                        onClick={() => {
                          setShowBlockedEmails(false);
                          setSelectedAccountId(account.id);
                          setAddingAccount(false);
                          setEditingAccount(false);
                          const name = splitAccountName(account.full_name);
                          setAccountEditForm({
                            ...name,
                            email: account.email,
                            phone: account.phone,
                          });
                          setError("");
                          setNotice("");
                          setTemporaryPassword("");
                        }}
                      >
                        <span className="account-avatar" aria-hidden="true">
                          {account.full_name.trim().charAt(0).toUpperCase()}
                        </span>
                        <span className="account-list-copy">
                          <strong>{account.full_name}</strong>
                          <span>{account.email}</span>
                          <small>{account.role} · {account.account_status}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
          <div className="account-detail-pane">
            {showBlockedEmails ? (
              <>
                <h3>Block an email address</h3>
                <form className="stack" onSubmit={addBlockedIdentifier}>
                  <div className="field email-suggestion-field">
                    <label htmlFor={blockedEmailInputId}>Email address</label>
                    <div className="email-suggestion-control" ref={emailSuggestionControlRef}>
                      <input
                        id={blockedEmailInputId}
                        type="email"
                        autoComplete="off"
                        required
                        maxLength="190"
                        value={blockForm.identifier_value}
                        onChange={(event) => {
                          const identifierValue = event.target.value;
                          setBlockForm((current) => ({
                            ...current,
                            identifier_type: "email",
                            identifier_value: identifierValue,
                          }));
                          setEmailSuggestionsOpen(Boolean(identifierValue.trim()));
                        }}
                      />
                      <button
                        className="email-suggestion-toggle"
                        type="button"
                        aria-label={emailSuggestionsOpen ? "Hide registered email suggestions" : "Show registered email suggestions"}
                        aria-expanded={emailSuggestionsOpen}
                        aria-controls="registered-email-suggestions"
                        onClick={() => setEmailSuggestionsOpen((open) => !open)}
                      >
                        <span className={`email-suggestion-chevron${emailSuggestionsOpen ? " open" : ""}`} aria-hidden="true" />
                      </button>
                      {emailSuggestionsOpen && (
                        <ul
                          className="email-suggestion-list"
                          id="registered-email-suggestions"
                          aria-label="Registered email suggestions"
                          role="listbox"
                        >
                          {registeredEmailSuggestions.length > 0 ? (
                            registeredEmailSuggestions.map((account) => (
                              <li key={account.id} role="option" aria-selected="false">
                                <button
                                  className="email-suggestion-option"
                                  type="button"
                                  onClick={() => {
                                    setBlockForm((current) => ({
                                      ...current,
                                      identifier_type: "email",
                                      identifier_value: account.email,
                                    }));
                                    setEmailSuggestionsOpen(false);
                                  }}
                                >
                                  <span>{account.email}</span>
                                  <small>{account.full_name}</small>
                                </button>
                              </li>
                            ))
                          ) : (
                            <li className="email-suggestion-empty">No registered emails match.</li>
                          )}
                        </ul>
                      )}
                    </div>
                  </div>
                  <Field label="Reason">
                    {(id) => (
                      <input
                        id={id}
                        required
                        maxLength="500"
                        value={blockForm.reason}
                        onChange={(event) =>
                          setBlockForm((current) => ({ ...current, reason: event.target.value }))
                        }
                      />
                    )}
                  </Field>
                  <button className="button danger" type="submit">Block email</button>
                </form>
              </>
            ) : addingAccount ? (
              <>
                <h3>Create an account</h3>
                {temporaryPassword && (
                  <div className="temporary-password" role="status">
                    <strong>Temporary password — shown once</strong>
                    <code>{temporaryPassword}</code>
                    <span>Copy it now and share it securely.</span>
                  </div>
                )}
                <form className="stack" onSubmit={addStaff}>
                  <Field label="Account role">
                    {(id) => (
                      <select
                        id={id}
                        value={form.role}
                        onChange={(event) =>
                          setForm({ ...form, role: event.target.value })
                        }
                      >
                        <option value="staff">Staff</option>
                        <option value="manager">Manager</option>
                      </select>
                    )}
                  </Field>
                  <div className="name-fields">
                    <Field label="First name">
                      {(id) => (
                        <input
                          id={id}
                          autoComplete="given-name"
                          value={form.first_name}
                          maxLength="75"
                          required
                          onChange={(event) =>
                            setForm({ ...form, first_name: event.target.value })
                          }
                        />
                      )}
                    </Field>
                    <Field label="Last name">
                      {(id) => (
                        <input
                          id={id}
                          autoComplete="family-name"
                          value={form.last_name}
                          maxLength="75"
                          required
                          onChange={(event) =>
                            setForm({ ...form, last_name: event.target.value })
                          }
                        />
                      )}
                    </Field>
                  </div>
                  <Field label="Email address">
                    {(id) => (
                      <input
                        id={id}
                        type="email"
                        value={form.email}
                        maxLength="190"
                        required
                        onChange={(event) =>
                          setForm({ ...form, email: event.target.value })
                        }
                      />
                    )}
                  </Field>
                  <PhoneNumberField
                    label="Mobile number"
                    value={form.phone}
                    onChange={(phone) => setForm((current) => ({ ...current, phone }))}
                  />
                  <button className="button" type="submit">
                    Create {form.role} account
                  </button>
                </form>
              </>
            ) : selectedAccount && editingAccount ? (
              <>
                <h3>Edit account details</h3>
                <form className="stack" onSubmit={saveAccountChanges}>
                  <div className="name-fields">
                    <Field label="First name">
                      {(id) => (
                        <input
                          id={id}
                          autoComplete="given-name"
                          value={accountEditForm.first_name}
                          maxLength="75"
                          required
                          onChange={(event) =>
                            setAccountEditForm({
                              ...accountEditForm,
                              first_name: event.target.value,
                            })
                          }
                        />
                      )}
                    </Field>
                    <Field label="Last name">
                      {(id) => (
                        <input
                          id={id}
                          autoComplete="family-name"
                          value={accountEditForm.last_name}
                          maxLength="75"
                          required
                          onChange={(event) =>
                            setAccountEditForm({
                              ...accountEditForm,
                              last_name: event.target.value,
                            })
                          }
                        />
                      )}
                    </Field>
                  </div>
                  <Field label="Email address">
                    {(id) => (
                      <input
                        id={id}
                        type="email"
                        value={accountEditForm.email}
                        maxLength="190"
                        required
                        onChange={(event) =>
                          setAccountEditForm({
                            ...accountEditForm,
                            email: event.target.value,
                          })
                        }
                      />
                    )}
                  </Field>
                  <PhoneNumberField
                    label="Phone number"
                    value={accountEditForm.phone}
                    onChange={(phone) =>
                      setAccountEditForm((current) => ({ ...current, phone }))
                    }
                  />
                  <div className="inline-form">
                    <button className="button" type="submit">Save changes</button>
                    <button
                      className="button secondary"
                      type="button"
                      onClick={() => setEditingAccount(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
                {String(selectedAccount.id) === String(currentUserId) && (
                  <PasswordChange
                    onChanged={onCurrentUserUpdated}
                    compact
                  />
                )}
              </>
            ) : selectedAccount ? (
              <>
                <div className="account-profile-heading">
                  <span className="account-avatar large" aria-hidden="true">
                    {selectedAccount.full_name.trim().charAt(0).toUpperCase()}
                  </span>
                  <div>
                    <h3>{selectedAccount.full_name}</h3>
                    <p>{selectedAccount.role} · {selectedAccount.account_status}</p>
                  </div>
                </div>
                <dl className="account-details">
                  <div><dt>Email</dt><dd>{selectedAccount.email}</dd></div>
                  <div><dt>Phone</dt><dd>{formatInternationalPhone(selectedAccount.phone)}</dd></div>
                  <div><dt>Created</dt><dd>{selectedAccount.created_at}</dd></div>
                  <div><dt>Last sign-in</dt><dd>{selectedAccount.last_login_at || "Never"}</dd></div>
                </dl>
                <div className="account-actions">
                  {(isSystemAdmin || selectedAccount.role !== "system_admin") && <button
                    className="button secondary small"
                    type="button"
                    onClick={() => beginEditAccount(selectedAccount)}
                  >
                    Edit details
                  </button>}
                  {(isSystemAdmin || selectedAccount.role !== "system_admin") && <>
                  {selectedAccount.account_status === "active" && (
                    <button
                      className="button secondary small"
                      type="button"
                      onClick={() => suspendStaff(selectedAccount.id)}
                    >
                      Suspend access
                    </button>
                  )}
                  {selectedAccount.account_status === "suspended" && (
                    <button
                      className="button secondary small"
                      type="button"
                      onClick={() => activateAccount(selectedAccount)}
                    >
                      Restore access
                    </button>
                  )}
                  {String(selectedAccount.id) !== String(currentUserId) && (
                    <button
                      className="button secondary small"
                      type="button"
                      onClick={() => resetAccountPassword(selectedAccount)}
                    >
                      Reset password
                    </button>
                  )}
                  <button
                    className="button danger small"
                    type="button"
                    onClick={removeAccount}
                  >
                    Remove account
                  </button>
                  </>}
                </div>
                {resetTemporaryPassword && (
                  <div className="temporary-password" role="status">
                    <strong>Temporary password — shown once</strong>
                    <code>{resetTemporaryPassword}</code>
                    <span>Share it with the account holder using a secure channel. They must change it after signing in.</span>
                  </div>
                )}
                {(isSystemAdmin || selectedAccount.role !== "system_admin") && <div className="remove-account-options">
                  <label>
                    <input
                      type="checkbox"
                      checked={removeBlockIdentifiers}
                      onChange={(event) =>
                        setRemoveBlockIdentifiers(event.target.checked)
                      }
                    />
                    Block this email and phone from future sign-ups
                  </label>
                  {removeBlockIdentifiers && (
                    <Field label="Reason for blocking">
                      {(id) => (
                        <input
                          id={id}
                          maxLength="500"
                          required
                          value={removeReason}
                          onChange={(event) => setRemoveReason(event.target.value)}
                        />
                      )}
                    </Field>
                  )}
                </div>}
                {!isSystemAdmin && selectedAccount.role === "system_admin" && (
                  <p className="hint">
                    System administrator accounts can only be managed by a system administrator.
                  </p>
                )}
                {selectedAccount.role === "guest" && (
                  <p className="hint">
                    Removal anonymizes this account while preserving its
                    historical reservations. The email-verification switch is
                    available in server settings.
                  </p>
                )}
              </>
            ) : (
              <p className="empty">Choose an account to see its details.</p>
            )}
          </div>
        </div>
      </section>}

    </>
  );
}

function AuthorizedPortal({ role, workspace = false }) {
  const [user, setUser] = useState(null);
  const [reservations, setReservations] = useState([]);
  const [reservationsError, setReservationsError] = useState("");
  const [turnstileSiteKey, setTurnstileSiteKey] = useState(null);
  const [managementView, setManagementView] = useState(
    role === "system_admin" ? "reports" : "manage"
  );
  const [staffWorkspaceView, setStaffWorkspaceView] = useState("reservations");
  const [guestAccountView, setGuestAccountView] = useState(
    role === "guest" && window.location.hash === "#/guest-settings"
      ? "settings"
      : "reservations"
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [unauthorized, setUnauthorized] = useState(false);

  useEffect(() => {
    getSession()
      .then(({ user: sessionUser, turnstile_site_key: siteKey }) => {
        setTurnstileSiteKey(siteKey);
        if (role === "any") {
          if (sessionUser) {
            const route = sessionUser.role === "guest"
              ? "guest"
              : sessionUser.role === "staff"
                ? "staff/app"
                : "manager/app";
            window.location.hash = `#/${route}`;
          }
        } else if (workspace) {
          const hasAccess = role === "manager"
            ? sessionUser?.role === "manager" || sessionUser?.role === "system_admin"
            : sessionUser?.role === role;
          if (hasAccess) {
            setUser(sessionUser);
            if (sessionUser.role === "system_admin") {
              setManagementView("reports");
            }
          } else if (sessionUser) {
            setUnauthorized(true);
          } else {
            window.location.hash = "#/sign-in";
          }
        } else if (role === "guest" && sessionUser?.role === "guest") {
          setUser(sessionUser);
        } else if (sessionUser) {
          const route = sessionUser.role === "guest"
            ? "guest"
            : sessionUser.role === "staff"
              ? "staff/app"
              : "manager/app";
          window.location.hash = `#/${route}`;
        }
        setLoading(false);
      })
      .catch((problem) => {
        setError(problem.message);
        setLoading(false);
      });
  }, [role]);

  useEffect(() => {
    if (!unauthorized) return undefined;
    const timer = window.setTimeout(() => {
      window.location.hash = "#/guest";
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [unauthorized]);

  useEffect(() => {
    if (role !== "guest" || !user) return;
    apiGet("guest/reservations")
      .then(({ reservations: accountReservations }) => {
        setReservations(accountReservations);
        setReservationsError("");
      })
      .catch((problem) => setReservationsError(problem.message));
  }, [role, user?.id]);

  async function signOut() {
    try {
      await apiPost("auth/logout");
      setUser(null);
      if (role !== "guest") window.location.hash = "#/guest";
    } catch (problem) {
      setError(problem.message);
    }
  }

  function onLogin(nextUser) {
    if (role === "any" || role === "guest") {
      const route = nextUser.role === "guest"
        ? "guest"
        : nextUser.role === "staff"
          ? "staff/app"
          : "manager/app";
      window.location.hash = `#/${route}`;
      return;
    }
    if (role === "manager" || role === "staff" || role === "system_admin") {
      const route = role === "system_admin" ? "system-admin" : role;
      window.location.hash = `#/${route}/app`;
      return;
    }
    setUser(nextUser);
  }

  const title =
    role === "any"
      ? "Sign in"
      : role === "system_admin"
      ? workspace ? "System administrator workspace" : "System administrator sign in"
      : role === "manager"
      ? workspace
        ? user?.role === "system_admin"
          ? "System administrator workspace"
          : "Manager workspace"
        : "Manager sign in"
      : role === "guest"
        ? loading ? "" : user ? "Account settings" : "Sign in"
        : workspace ? "Staff workspace" : "Staff sign in";
  const isManagementWorkspace =
    workspace && user && (role === "manager" || role === "system_admin");
  const isStaffWorkspace =
    workspace && role === "staff" && user && !user.must_change_password;
  const isGuestAccountWorkspace =
    role === "guest" && user && !user.must_change_password;
  const workspaceRole = isStaffWorkspace
    ? "Staff"
    : isGuestAccountWorkspace
      ? "Guest"
      : undefined;
  const teamMessengerEnabled = Boolean(
    user &&
    !user.must_change_password &&
    ["staff", "manager", "system_admin"].includes(user.role)
  );
  const showPortalAccountControls =
    user && !user.must_change_password && (role === "guest" || role === "staff");

  if (unauthorized) {
    return (
      <PortalFrame title="Unauthorized access">
        <section className="panel auth-panel">
          <p role="status">
            Unauthorize access, redirecting to home page in a second
          </p>
        </section>
      </PortalFrame>
    );
  }

  return (
    <PortalFrame
      title={isManagementWorkspace || isStaffWorkspace ? "" : title}
      showBack={!isManagementWorkspace}
      wide={isManagementWorkspace || isStaffWorkspace}
      showThemeControl={!isManagementWorkspace && !isStaffWorkspace || !user || user.must_change_password}
      workspaceRole={workspaceRole}
      accountName={workspaceRole ? user.full_name : undefined}
      accountRole={workspaceRole === "Guest" ? user.role : undefined}
      onSignOut={signOut}
      onAccountSettings={isStaffWorkspace
        ? () => setStaffWorkspaceView("settings")
        : isManagementWorkspace
          ? () => setManagementView("settings")
          : undefined}
      active={isStaffWorkspace ? staffWorkspaceView : undefined}
      onNavigate={isStaffWorkspace ? setStaffWorkspaceView : undefined}
      backLink={Boolean(workspaceRole)}
      showTeamMessenger={teamMessengerEnabled}
      accountActions={showPortalAccountControls && !workspaceRole && (
        <WorkspaceAccountControls
          accountName={user.full_name}
          onSignOut={signOut}
          onAccountSettings={role === "guest"
            ? () => setGuestAccountView("settings")
            : undefined}
        />
      )}
    >
      {loading && <p>Checking your sign-in…</p>}
      {error && <Notice error>{error}</Notice>}
      {!loading && !user && (
        <LoginForm
          role={role === "any" || role === "guest" ? "any" : role}
          onLogin={onLogin}
          turnstileSiteKey={turnstileSiteKey}
        />
      )}
      {user?.must_change_password && (
        <PasswordChange onChanged={setUser} />
      )}
      {user && !user.must_change_password && (
        <>
          {role === "manager" || role === "system_admin" ? (
            <>
              <ManagerDashboard
                role={user.role === "system_admin" ? "System administrator" : "Manager"}
                view={managementView}
                onNavigate={setManagementView}
                backLink={isManagementWorkspace}
                accountName={user.full_name}
                onSignOut={signOut}
                onAccountSettings={() => setManagementView("settings")}
              >
                {managementView === "settings" ? (
                  <AdminAccountSettings user={user} onUserUpdated={setUser} />
                ) : (
                  <ManagerStaffPanel
                    isSystemAdmin={user.role === "system_admin"}
                    section={managementView}
                    currentUserId={user.id}
                    onCurrentUserUpdated={setUser}
                  />
                )}
              </ManagerDashboard>
            </>
          ) : role === "guest" ? (
            <>
              <nav className="panel auth-panel account-category-tabs" aria-label="Account sections">
                {[
                  ["reservations", "Reservations"],
                  ["settings", "Settings"],
                ].map(([section, label]) => (
                  <button
                    className={`nav-link${guestAccountView === section ? " active" : ""}`}
                    type="button"
                    key={section}
                    aria-current={guestAccountView === section ? "page" : undefined}
                    onClick={() => setGuestAccountView(section)}
                  >
                    {label}
                  </button>
                ))}
              </nav>
              {guestAccountView === "settings" ? (
                <GuestAccountSettings
                  key={user.id}
                  user={user}
                  onUserUpdated={setUser}
                />
              ) : (
                <section className="panel auth-panel section-gap">
                  <h2>My reservations</h2>
                  {reservationsError && <Notice error>{reservationsError}</Notice>}
                  {reservations.length === 0 ? (
                    <p>No reservations have been made yet.</p>
                  ) : (
                    reservations.map((booking) => (
                      <p key={booking.reference_code}>
                        {booking.reference_code} · {booking.accommodation_name}
                        {" · "}{formatDate(booking.starts_at.slice(0, 10))}
                        {" · "}{booking.status.charAt(0).toUpperCase() + booking.status.slice(1)}
                      </p>
                    ))
                  )}
                </section>
              )}
            </>
          ) : (
            workspace ? (
              staffWorkspaceView === "settings" ? (
                <>
                  <PageHeading title="Staff settings" />
                  <PersonalInformationForm user={user} onUserUpdated={setUser} />
                  <PasswordChange onChanged={setUser} />
                </>
              ) : (
                  <StaffDashboard view={staffWorkspaceView} />
              )
            ) : <StaffDashboard />
          )}
        </>
      )}
    </PortalFrame>
  );
}

export function StaffPortal() {
  return <AuthorizedPortal role="staff" />;
}

export function StaffWorkspace() {
  return <AuthorizedPortal role="staff" workspace />;
}

export function GuestPortal() {
  return <AuthorizedPortal role="guest" />;
}

export function GuestSettings() {
  return <AuthorizedPortal role="guest" />;
}

export function SignInPortal() {
  return <AuthorizedPortal role="any" />;
}

export function ManagerWorkspace() {
  return <AuthorizedPortal role="manager" workspace />;
}
