import { useEffect, useRef, useState } from "react";
import { apiGet, apiPost, getSession } from "./api";
import { Field, Notice, PageHeading } from "../shared/UI";
import StaffDashboard from "../staff/Staff";
import ManagerDashboard from "../manager/Manager";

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

function PortalFrame({ title, children }) {
  return (
    <main className="portal-frame">
      <a className="portal-back" href="#/guest">
        Back to accommodation
      </a>
      <PageHeading title={title} />
      {children}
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
  return (
    <PortalFrame title="Create a guest account">
      <section className="panel auth-panel">
        <p>
          Guest account creation is not available yet because the
          resort's SMS phone-verification service has not been
          configured. No account or password will be collected until
          verification can be completed securely.
        </p>
        <p className="hint auth-note">
          Already have a verified account?{" "}
          <a href="#/guest-login">Sign in</a>.
        </p>
      </section>
    </PortalFrame>
  );
}

function PasswordChange({ onChanged }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    setError("");
    if (newPassword !== confirmPassword) {
      setError("The new passwords do not match.");
      return;
    }

    try {
      const response = await apiPost("auth/change-password", {
        current_password: currentPassword,
        new_password: newPassword,
      });
      onChanged(response.user);
    } catch (problem) {
      setError(problem.message);
    }
  }

  return (
    <section className="panel auth-panel">
      <h2>Change your temporary password</h2>
      {error && <Notice error>{error}</Notice>}
      <form className="stack" onSubmit={submit}>
        <PasswordField
          label="Temporary/current password"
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
    </section>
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
      <p>
        {role === "guest"
          ? "Sign in to your guest account. Creating guest accounts is temporarily unavailable until phone verification is configured."
          : role === "manager"
          ? "Manager accounts are created during setup or by an existing manager."
          : "Staff accounts are created and authorized by a manager."}
      </p>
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
      {role === "guest" ? (
        <p className="hint auth-note">
          Need an account?{" "}
          <a href="#/guest-register">Sign up</a>
        </p>
      ) : null}
    </section>
  );
}

function ManagerStaffPanel() {
  const [staff, setStaff] = useState([]);
  const [form, setForm] = useState({
    role: "staff",
    full_name: "",
    email: "",
    phone: "",
  });
  const [temporaryPassword, setTemporaryPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [securityEvents, setSecurityEvents] = useState([]);
  const [securityEventsError, setSecurityEventsError] = useState("");

  async function refreshStaff() {
    const [accountResult, securityResult] = await Promise.allSettled([
      apiGet("manager/staff"),
      apiGet("manager/security-events"),
    ]);
    if (accountResult.status === "rejected") {
      throw accountResult.reason;
    }

    setStaff(accountResult.value.staff);
    if (securityResult.status === "fulfilled") {
      setSecurityEvents(securityResult.value.events);
      setSecurityEventsError("");
    } else {
      setSecurityEventsError(securityResult.reason.message);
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

    try {
      const endpoint =
        form.role === "manager" ? "manager/managers" : "manager/staff";
      const response = await apiPost(endpoint, form);
      setTemporaryPassword(response.temporary_password);
      setNotice(response.message);
      setForm({
        role: form.role,
        full_name: "",
        email: "",
        phone: "",
      });
      await refreshStaff();
    } catch (problem) {
      setError(problem.message);
    }
  }

  async function suspendStaff(id) {
    setError("");
    setNotice("");
    try {
      await apiPost(`manager/staff/${id}/suspend`, { confirm: true });
      setNotice("Staff access has been suspended.");
      await refreshStaff();
    } catch (problem) {
      setError(problem.message);
    }
  }

  return (
    <>
      <section className="panel auth-panel">
        <h2>Login security alerts</h2>
        {securityEventsError ? (
          <Notice error>{securityEventsError}</Notice>
        ) : securityEvents.length === 0 ? (
          <p>No high-risk login alerts in the last 24 hours.</p>
        ) : (
          <div className="staff-list">
            {securityEvents.map((event) => (
              <article
                className="staff-list-row"
                key={`${event.event_type}-${event.first_seen_at}`}
              >
                <div>
                  <strong>
                    {event.severity} · {event.event_type}
                  </strong>
                  <span>
                    {event.details?.failed_attempts ?? 0} failed attempts
                    {" · "}
                    {event.details?.distinct_identities ?? 0} different
                    account identifiers
                  </span>
                  <small>
                    {event.occurrences} blocked/throttled requests ·
                    latest {event.last_seen_at}
                  </small>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="panel auth-panel">
        <h2>Authorize an account</h2>
        <p>
          The system generates a one-time temporary password.
          Give it directly to the account holder through a secure
          channel; they must change it at first sign-in.
        </p>
        {error && <Notice error>{error}</Notice>}
        {notice && <Notice>{notice}</Notice>}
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
          <Field label="Full name">
            {(id) => (
              <input
                id={id}
                value={form.full_name}
                maxLength="150"
                required
                onChange={(event) =>
                  setForm({ ...form, full_name: event.target.value })
                }
              />
            )}
          </Field>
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
          <Field label="Mobile number">
            {(id) => (
              <input
                id={id}
                type="tel"
                value={form.phone}
                maxLength="30"
                required
                onChange={(event) =>
                  setForm({ ...form, phone: event.target.value })
                }
              />
            )}
          </Field>
          <button className="button" type="submit">
            Create authorized {form.role} account
          </button>
        </form>
      </section>

      <section className="panel auth-panel section-gap">
        <h2>Authorized accounts</h2>
        {staff.length === 0 ? (
          <p>No staff accounts have been created.</p>
        ) : (
          <div className="staff-list">
            {staff.map((member) => (
              <article className="staff-list-row" key={member.id}>
                <div>
                  <strong>{member.full_name}</strong>
                  <span>{member.email}</span>
                  <small>
                    {member.role} · {member.account_status}
                  </small>
                </div>
                {member.role === "staff" &&
                  member.account_status === "active" && (
                  <button
                    className="button danger small"
                    type="button"
                    onClick={() => suspendStaff(member.id)}
                  >
                    Suspend access
                  </button>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function AuthorizedPortal({ role }) {
  const [user, setUser] = useState(null);
  const [turnstileSiteKey, setTurnstileSiteKey] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    getSession()
      .then(({ user: sessionUser, turnstile_site_key: siteKey }) => {
        setTurnstileSiteKey(siteKey);
        if (sessionUser?.role === role) {
          setUser(sessionUser);
        }
        setLoading(false);
      })
      .catch((problem) => {
        setError(problem.message);
        setLoading(false);
      });
  }, [role]);

  async function signOut() {
    try {
      await apiPost("auth/logout");
      setUser(null);
    } catch (problem) {
      setError(problem.message);
    }
  }

  const title =
    role === "manager"
      ? "Manager access"
      : role === "guest"
        ? "Guest sign in"
        : "Staff access";

  return (
    <PortalFrame title={title}>
      {loading && <p>Checking your sign-in…</p>}
      {error && <Notice error>{error}</Notice>}
      {!loading && !user && (
        <LoginForm
          role={role}
          onLogin={setUser}
          turnstileSiteKey={turnstileSiteKey}
        />
      )}
      {user?.must_change_password && (
        <PasswordChange onChanged={setUser} />
      )}
      {user && !user.must_change_password && (
        <>
          <div className="panel auth-panel">
            <div className="section-title">
              <div>
                <h2>Signed in as {user.full_name}</h2>
                <p>{user.email} · {user.role}</p>
              </div>
              <button
                className="button secondary"
                type="button"
                onClick={signOut}
              >
                Sign out
              </button>
            </div>
          </div>
          {role === "manager" ? (
            <>
              <p className="hint">
                Reservation and report data below is a local browser demo, not production database data.
              </p>
              <ManagerStaffPanel />
              <ManagerDashboard />
            </>
          ) : role === "guest" ? (
            <section className="panel auth-panel section-gap">
              <h2>Guest account signed in</h2>
              <p>
                Guest reservations are not connected to this
                prototype yet. You can browse available
                accommodations while booking services are being
                completed.
              </p>
              <a className="button" href="#/guest">
                Browse accommodations
              </a>
            </section>
          ) : (
            <>
              <p className="hint">
                Reservation and availability data below is a local browser demo, not production database data.
              </p>
              <StaffDashboard />
            </>
          )}
        </>
      )}
    </PortalFrame>
  );
}

export function StaffPortal() {
  return <AuthorizedPortal role="staff" />;
}

export function GuestPortal() {
  return <AuthorizedPortal role="guest" />;
}

export function ManagerPortal() {
  return <AuthorizedPortal role="manager" />;
}
