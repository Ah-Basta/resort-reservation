import { createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { apiGet } from "../auth/api";
import {
  formatDate,
  roomById,
  useResort,
} from "./Store";

const NOTIFICATION_READ_KEY = "resort-booking-notification-read-v1";
const ConfirmationContext = createContext(null);

export function ConfirmationProvider({ children }) {
  const [message, setMessage] = useState("");
  const resolveConfirmation = useRef(null);

  function confirmAction(nextMessage) {
    return new Promise((resolve) => {
      resolveConfirmation.current = resolve;
      setMessage(nextMessage);
    });
  }

  function finishConfirmation(confirmed) {
    resolveConfirmation.current?.(confirmed);
    resolveConfirmation.current = null;
    setMessage("");
  }

  return (
    <ConfirmationContext.Provider value={confirmAction}>
      {children}
      {message && (
        <Modal
          title="Confirm action"
          className="confirmation-dialog"
          showCloseButton={false}
          onClose={() => finishConfirmation(false)}
        >
          <p>{message}</p>
          <div className="actions">
            <button
              className="button secondary small"
              type="button"
              onClick={() => finishConfirmation(false)}
            >
              Cancel
            </button>
            <button
              className="button danger small"
              type="button"
              onClick={() => finishConfirmation(true)}
            >
              Confirm
            </button>
          </div>
        </Modal>
      )}
    </ConfirmationContext.Provider>
  );
}

export function useConfirmation() {
  const confirmAction = useContext(ConfirmationContext);
  if (!confirmAction) {
    throw new Error("useConfirmation must be used within ConfirmationProvider");
  }
  return confirmAction;
}

function readNotificationStates() {
  try {
    return JSON.parse(window.localStorage.getItem(NOTIFICATION_READ_KEY) || "{}");
  } catch {
    return {};
  }
}

function notificationKey(reservation) {
  return [
    reservation.reference_code,
    reservation.status,
    reservation.discount_percent,
    reservation.discount_amount,
    reservation.paid_amount,
    reservation.paid_methods,
    reservation.refund_pending,
    reservation.refund_paid,
    reservation.refund_percent,
  ].join(":");
}

function formatCurrency(amount) {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    maximumFractionDigits: 2,
  }).format(Number(amount) || 0);
}

function saveNotificationStates(nextStates) {
  try {
    window.localStorage.setItem(NOTIFICATION_READ_KEY, JSON.stringify(nextStates));
  } catch {
    // Keep this session's state even when browser storage is unavailable.
  }
}

function ThemeSwitch({ theme, onToggle }) {
  const nextTheme = theme === "dark" ? "light" : "dark";

  return (
    <button
      className={`theme-switch${theme === "dark" ? " is-dark" : ""}`}
      type="button"
      role="switch"
      aria-checked={theme === "dark"}
      aria-label={`Switch to ${nextTheme} theme`}
      title={`Switch to ${nextTheme} theme`}
      onClick={onToggle}
    >
      <span className={`theme-switch-glyph ${theme}`} aria-hidden="true" />
      <span className="theme-switch-track" aria-hidden="true">
        <span className="theme-switch-thumb" />
      </span>
    </button>
  );
}

export function ThemeControl() {
  const { theme, setTheme } = useResort();

  return (
    <ThemeSwitch
      theme={theme}
      onToggle={() => setTheme(theme === "dark" ? "light" : "dark")}
    />
  );
}

function profileInitials(accountName) {
  return accountName
    ?.trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase() || "?";
}

function accountPanelPath(accountRole) {
  return {
    guest: "#/guest-login",
    staff: "#/staff/app",
    manager: "#/manager/app",
    system_admin: "#/system-admin/app",
  }[accountRole] || "#/sign-in";
}

function ProfileLink({
  accountName,
  accountRole,
  onSignOut,
  onAccountSettings,
}) {
  if (accountName && onSignOut) {
    return (
      <ProfileMenu
        accountName={accountName}
        onSignOut={onSignOut}
        onAccountSettings={onAccountSettings}
      />
    );
  }

  return (
    <a
      className="account-link profile-avatar"
      href={accountPanelPath(accountRole)}
      aria-label={accountName ? `Open ${accountRole} panel` : "Sign in"}
      title={accountName || "Sign in"}
    >
      {accountName ? (
        profileInitials(accountName)
      ) : (
        <span className="profile-placeholder" aria-hidden="true" />
      )}
    </a>
  );
}

function ProfileMenu({ accountName, onSignOut, onAccountSettings }) {
  const [open, setOpen] = useState(false);
  const confirmAction = useConfirmation();

  return (
    <div
      className={`profile-menu${open ? " is-open" : ""}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        className="account-link profile-avatar"
        type="button"
        aria-label={onAccountSettings
          ? `Open account settings for ${accountName}`
          : `Account options for ${accountName}`}
        aria-haspopup="true"
        aria-expanded={open}
        title={accountName}
        onClick={() => {
          if (onAccountSettings) {
            setOpen(false);
            onAccountSettings();
          } else {
            setOpen(true);
          }
        }}
      >
        {profileInitials(accountName)}
      </button>
      <div className="profile-menu-popover">
        <button
          className="profile-sign-out"
          type="button"
          onClick={async () => {
            if (await confirmAction("Are you sure you want to sign out?")) {
              onSignOut();
            }
          }}
        >
          Sign out
        </button>
      </div>
    </div>
  );
}

export function WorkspaceAccountControls({
  accountName,
  onSignOut,
  onAccountSettings,
}) {
  return (
    <div className="workspace-account-controls">
      <ThemeControl />
      <ProfileMenu
        accountName={accountName}
        onSignOut={onSignOut}
        onAccountSettings={onAccountSettings}
      />
    </div>
  );
}

function ReservationNotifications() {
  const [open, setOpen] = useState(false);
  const [reservations, setReservations] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [readStates, setReadStates] = useState(readNotificationStates);
  const [openMenuFor, setOpenMenuFor] = useState(null);
  const controlRef = useRef(null);
  useEffect(() => {
    let active = true;

    async function refreshReservations() {
      try {
        const response = await apiGet("guest/reservations");
        if (active) {
          setReservations(response.reservations || []);
          setError("");
        }
      } catch (problem) {
        if (active) setError(problem.message);
      } finally {
        if (active) setLoading(false);
      }
    }

    refreshReservations();
    const intervalId = window.setInterval(refreshReservations, 15000);
    window.addEventListener("reservation-status-updated", refreshReservations);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener("reservation-status-updated", refreshReservations);
    };
  }, []);

  useEffect(() => {
    if (!open) return undefined;

    function dismissOutside(event) {
      if (!controlRef.current?.contains(event.target)) {
        setOpen(false);
        setOpenMenuFor(null);
      }
    }

    function dismissOnEscape(event) {
      if (event.key === "Escape") {
        setOpen(false);
        setOpenMenuFor(null);
      }
    }

    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [open]);

  const unreadCount = reservations.filter(
    (reservation) => !readStates[notificationKey(reservation)]
  ).length;

  function setReservationRead(reservation, isRead) {
    const key = notificationKey(reservation);
    setReadStates((current) => {
      const next = { ...current, [key]: isRead };
      saveNotificationStates(next);
      return next;
    });
    setOpenMenuFor(null);
  }

  function markAllRead() {
    setReadStates((current) => {
      const next = { ...current };
      reservations.forEach((reservation) => {
        next[notificationKey(reservation)] = true;
      });
      saveNotificationStates(next);
      return next;
    });
    setOpenMenuFor(null);
  }

  async function toggleNotifications() {
    if (open) {
      setOpen(false);
      setOpenMenuFor(null);
      return;
    }

    setOpen(true);
    setLoading(true);
    setError("");
    window.dispatchEvent(new Event("reservation-status-updated"));
  }

  return (
    <div className="notification-control" ref={controlRef}>
      <button
        className={`notification-button${unreadCount > 0 ? " has-unread" : ""}`}
        type="button"
        aria-label={`Booking notifications${unreadCount ? `, ${unreadCount} unread` : ""}`}
        aria-expanded={open}
        aria-controls="booking-notifications"
        title="Booking notifications"
        onClick={toggleNotifications}
      >
        <span className="notification-bell" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="notification-count" aria-hidden="true">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>
      {open && (
        <section
          className="notification-panel"
          id="booking-notifications"
          aria-label="Booking notifications"
        >
          <div className="notification-heading">
            <h2>Booking status</h2>
            <button
              className="mark-all-read-button"
              type="button"
              disabled={unreadCount === 0}
              onClick={markAllRead}
            >
              Mark all read
            </button>
          </div>
          {loading && <p>Loading booking updates…</p>}
          {error && <Notice error>{error}</Notice>}
          {!loading && !error && reservations.length === 0 && (
            <p>No reservations yet.</p>
          )}
          {!loading && !error && reservations.length > 0 && (
            <ul className="notification-list">
              {reservations.map((reservation) => {
                const status = reservation.status
                  .split("_")
                  .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
                  .join(" ");
                const discountPercent = Number(reservation.discount_percent || 0);
                const refundPending = Number(reservation.refund_pending || 0);
                const hasDiscount = reservation.status === "confirmed" && discountPercent > 0;
                const recordedRefundPercent = Number(reservation.refund_percent || 0);
                const refundPercent = recordedRefundPercent > 0
                  ? recordedRefundPercent
                  : reservation.status === "cancelled"
                    ? reservation.refund_reason === "guest_request" ? 85 : 100
                    : 0;
                const paidAmount = Number(reservation.paid_amount || 0);
                const inferredRefund = reservation.status === "cancelled"
                  ? paidAmount * refundPercent / 100
                  : hasDiscount
                    ? Math.max(0, paidAmount - Number(reservation.total_price || 0))
                    : 0;
                const storedRefund = Math.min(
                  Number(reservation.refund_amount || 0),
                  paidAmount
                );
                const refundPaid = Math.min(Number(reservation.refund_paid || 0), paidAmount)
                  || (refundPending > 0 ? 0 : storedRefund || inferredRefund);
                const cancellationFee = Number(reservation.cancellation_fee || 0)
                  || Math.max(0, paidAmount - refundPaid);
                const statusMessage = reservation.status === "pending"
                  ? "Your booking is currently being processed."
                  : refundPaid > 0 && hasDiscount
                    ? `Your booking was confirmed with a ${discountPercent}% discount. ${formatCurrency(refundPaid)} was refunded to your account. Contact the resort if you think this is a mistake.`
                    : refundPaid > 0 && reservation.status === "cancelled" && reservation.refund_reason === "guest_request"
                      ? `Your booking was cancelled at your request. After a ${100 - refundPercent}% inconvenience fee of ${formatCurrency(cancellationFee)}, ${formatCurrency(refundPaid)} was refunded to your account. Contact the resort if you think this is a mistake.`
                      : refundPaid > 0 && reservation.status === "cancelled"
                        ? `Your booking was cancelled by the resort. Your full refund of ${formatCurrency(refundPaid)} was returned to your account. Contact the resort if you think this is a mistake.`
                        : refundPaid > 0
                    ? `${formatCurrency(refundPaid)} was refunded to your account. Contact the resort if you think this is a mistake.`
                    : refundPending > 0
                      ? `${hasDiscount ? `Your booking was confirmed with a ${discountPercent}% discount. ` : ""}A ${refundPercent > 0 ? `${refundPercent}% ` : ""}refund of ${formatCurrency(refundPending)} is being processed.`
                      : hasDiscount
                        ? `Your booking was confirmed with a ${discountPercent}% discount (${formatCurrency(reservation.discount_amount)} off your balance).`
                        : reservation.status === "confirmed"
                            ? Number(reservation.paid_amount || 0) > 0
                              ? `Your booking is confirmed. Payment of ${formatCurrency(reservation.paid_amount)} received via ${reservation.paid_methods || "your selected method"}.`
                              : "Your booking is confirmed."
                          : reservation.status === "cancelled"
                            ? paidAmount > 0
                              ? "Your booking was cancelled. No refund is due under the selected policy. Contact the resort if you think this is a mistake."
                              : "Your booking was cancelled. No payment was received, so no refund is due. Contact the resort if you think this is a mistake."
                            : "Your booking was cancelled.";
                const isRead = Boolean(readStates[notificationKey(reservation)]);
                const menuOpen = openMenuFor === reservation.reference_code;
                return (
                  <li
                    className={`notification-item${isRead ? " is-read" : " is-unread"}`}
                    key={reservation.reference_code}
                  >
                    <div className="notification-item-heading">
                      <strong>{reservation.accommodation_name}</strong>
                      <div className="notification-item-actions">
                        <span className={`badge ${reservation.status.replaceAll("_", "-")}`}>
                          {status}
                        </span>
                        <div className="notification-menu-wrap">
                          <button
                            className="notification-more-button"
                            type="button"
                            aria-label={`More options for reservation ${reservation.reference_code}`}
                            aria-expanded={menuOpen}
                            onClick={() => setOpenMenuFor(menuOpen ? null : reservation.reference_code)}
                          >
                            <span className="notification-more-icon" aria-hidden="true">
                              <i /><i /><i />
                            </span>
                          </button>
                          {menuOpen && (
                            <div className="notification-item-menu">
                              <button
                                type="button"
                                onClick={() => setReservationRead(reservation, !isRead)}
                              >
                                Mark as {isRead ? "unread" : "read"}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                    <small>Reservation {reservation.reference_code}</small>
                    <p>{statusMessage}</p>
                    <small>Arrival {formatDate(reservation.starts_at.slice(0, 10))}</small>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

export function Layout({
  children,
  role = "Guest",
  active,
  onNavigate,
  mobile = false,
  workspaceName = "Sign in or sign up",
  accountName,
  accountRole,
  backLink = false,
  onSignOut,
  onAccountSettings,
}) {
  const { storageError } = useResort();
  const isManagementLayout =
    role === "Manager" || role === "System administrator";
  const isWorkspaceLayout =
    isManagementLayout || role === "Staff" || (role === "Guest" && backLink);

  const items =
    role === "Guest"
      ? []
      : role === "Staff"
        ? [
            ["reservations", "Reservations"],
            ["manage", "Manage"],
            ["settings", "Settings"],
          ]
        : [
            ["manage", "Manage"],
            ["reports", "Reports"],
            ["accounts", "Accounts"],
            ["settings", "Settings"],
          ];

  return (
    <div className={mobile ? "app phone-app" : "app"}>
      <header className={`site-header${
        role === "Guest" || isWorkspaceLayout ? " sticky-header" : ""
      }${isWorkspaceLayout ? " management-site-header" : ""}`}>
        <div className={`header-inner${
          isWorkspaceLayout ? " management-header-inner" : ""
        }`}>
          {isWorkspaceLayout && backLink && (
            <a
              className="button secondary management-header-back"
              href="#/guest"
              aria-label="Back to accommodations"
              title="Back to accommodations"
            >
              ←
            </a>
          )}
          {role !== "Manager" && role !== "System administrator" && !(isWorkspaceLayout && backLink) && (
            <a
              className="brand"
              href="#/guest"
              onClick={(event) => {
                if (!window.location.hash || window.location.hash === "#/guest") {
                  event.preventDefault();
                  window.location.reload();
                }
              }}
            >
              <img
                className="brand-logo"
                src="/resort-logo.svg"
                alt="Resort Reservation"
              />
            </a>
          )}

          {items.length > 0 && (
            <nav
              className={isWorkspaceLayout ? "management-nav" : undefined}
              aria-label={`${role} navigation`}
            >
              {items.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={`nav-link ${
                    active === key ? "active" : ""
                  }`}
                  aria-current={
                    active === key ? "page" : undefined
                  }
                  onClick={() => onNavigate(key)}
                >
                  {label}
                </button>
              ))}
            </nav>
          )}

          {role === "Guest" ? (
            <div className="header-account-actions">
              <ThemeControl />
              {accountRole === "guest" && accountName && <ReservationNotifications />}
              <ProfileLink
                accountName={accountName}
                accountRole={accountRole}
                onSignOut={onSignOut}
                onAccountSettings={onAccountSettings}
              />
            </div>
          ) : isWorkspaceLayout && accountName ? (
            <div className="management-account-actions">
              <WorkspaceAccountControls
                accountName={accountName}
                onSignOut={onSignOut}
                onAccountSettings={onAccountSettings}
              />
            </div>
          ) : role !== "Manager" && role !== "System administrator" ? (
            workspaceName && (
              <span className="workspace-name">
                {`${role} workspace`}
              </span>
            )
          ) : null}
        </div>
      </header>

      <main className="main">
        {storageError && (
          <Notice>{storageError}</Notice>
        )}

        {children}
      </main>
      {(role === "Guest" || isManagementLayout) && (
        <footer className="site-footer">
          {isManagementLayout ? (
            <div className="site-footer-inner workspace-footer-inner">
              <section className="footer-brand" aria-label="Resort Reservation">
                <strong>Resort Reservation</strong>
                <span>Management workspace</span>
              </section>
              <section className="footer-contact" aria-label="Manager contact">
                <h2>Manager</h2>
                <span>Jopete Olajay</span>
                <a href="mailto:jopete0909@gmail.com">jopete0909@gmail.com</a>
                <a href="tel:+639457825639">+63 9457825639</a>
              </section>
              <section className="footer-contact" aria-label="Administrator contact">
                <h2>Administrator</h2>
                <span>Glen Orido</span>
                <a href="mailto:glen2710@gmail.com">glen2710@gmail.com</a>
                <a href="tel:+639171234567">+63 9171234567</a>
              </section>
              <p className="footer-note">
                Authorized staff only. © {new Date().getFullYear()} Resort Reservation.
              </p>
            </div>
          ) : (
            <div className="site-footer-inner">
              <section className="footer-contact" aria-label="Manager contact">
                <h2>Manager</h2>
                <span>Jopete Olajay</span>
                <a href="mailto:jopete0909@gmail.com">jopete0909@gmail.com</a>
                <a href="tel:+639457825639">+63 9457825639</a>
              </section>
              <section className="footer-contact" aria-label="Administrator contact">
                <h2>Administrator</h2>
                <span>Glen Orido</span>
                <a href="mailto:glen2710@gmail.com">glen2710@gmail.com</a>
                <a href="tel:+639171234567">+63 9171234567</a>
              </section>
              <section className="footer-contact" aria-label="Social media">
                <h2>Follow us</h2>
                <a href="https://facebook.com/yourresort">Facebook</a>
                <a href="https://www.instagram.com/accounts/login/">Instagram</a>
              </section>
            </div>
          )}
        </footer>
      )}
    </div>
  );
}

export function Modal({
  title,
  onClose,
  children,
  className = "",
  showCloseButton = true,
  closeOnBackdrop = true,
}) {
  const dialogRef = useRef(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    dialog.showModal();

    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className={`modal ${className}`}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal-heading">
        <h2 id={titleId}>{title}</h2>
        {showCloseButton && (
          <button
            className="button secondary small"
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close"
          >
            ×
          </button>
        )}
      </div>
      {children}
    </dialog>
  );
}

export function PageHeading({ title, subtitle }) {
  return (
    <div className="page-heading">
      <h1>{title}</h1>
      {subtitle && <p>{subtitle}</p>}
    </div>
  );
}

export function Field({ label, children, className = "" }) {
  const id = useId();

  return (
    <label className={`field ${className}`} htmlFor={id}>
      <span>{label}</span>

      {typeof children === "function"
        ? children(id)
        : children}
    </label>
  );
}

export function Badge({ children }) {
  return (
    <span
      className={`badge ${String(children)
        .toLowerCase()
        .replaceAll(" ", "-")}`}
    >
      {children}
    </span>
  );
}

export function Notice({ children, error = false }) {
  return (
    <div
      className={`notice ${error ? "error" : ""}`}
      role={error ? "alert" : "status"}
    >
      {children}
    </div>
  );
}

export function BookingDetails({ booking }) {
  const room = roomById(booking.roomId);
  const currency = (amount) =>
    new Intl.NumberFormat("en-PH", {
      style: "currency",
      currency: "PHP",
      maximumFractionDigits: 0,
    }).format(amount);

  const rows = [
    ["Booking reference", booking.id],
    ["Room / spot", room?.name],
    ["Guest", `${booking.firstName} ${booking.lastName}`],
    ["Check-in / arrival", formatDate(booking.arrival)],
    [
      "Check-out / departure",
      room?.type === "Spot"
        ? "Day visit"
        : formatDate(booking.departure),
    ],
    ["Guests", `${booking.guests} adults`],
    ["Status", booking.status],
    ...(booking.totalPrice
      ? [
          ["Total price", currency(booking.totalPrice)],
          [
            "Selected payment",
            booking.paymentChoice === "full"
              ? "Pay in full"
              : "50% deposit",
          ],
          ["Amount in demo", currency(booking.paymentAmount)],
          ["Payment status", booking.paymentStatus],
        ]
      : []),
  ];

  return (
    <dl className="details">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ReservationTable({
  bookings,
  onSelect,
  className = "",
}) {
  return (
    <div className={`table-scroll ${className}`.trim()}>
      <table>
        <caption className="sr-only">
          Reservations
        </caption>

        <thead>
          <tr>
            <th scope="col">Reference</th>
            <th scope="col">Guest</th>
            <th scope="col">Room / spot</th>
            <th scope="col">Dates</th>
            <th scope="col">Guests</th>
            <th scope="col">Status</th>
            {onSelect && <th scope="col">Action</th>}
          </tr>
        </thead>

        <tbody>
          {bookings.map((booking) => (
            <tr key={booking.id}>
              <td>{booking.id}</td>

              <td>
                {booking.firstName} {booking.lastName}
              </td>

              <td>
                {booking.roomName || roomById(booking.roomId)?.name || "—"}
                {booking.add_ons?.length > 0 && (
                  <small className="reservation-addon-summary">
                    {booking.add_ons.map((addon) => `${addon.name} x${addon.quantity}`).join(", ")}
                  </small>
                )}
              </td>

              <td>
                {formatDate(booking.arrival)}
                {booking.departure !== booking.arrival && (
                  <> – {formatDate(booking.departure)}</>
                )}
              </td>

              <td>{booking.guests} adults</td>

              <td>
                <Badge>{booking.status}</Badge>
              </td>

              {onSelect && (
                <td>
                  <button
                    type="button"
                    className="button secondary small"
                    aria-label={`View ${booking.id}`}
                    onClick={() => onSelect(booking.id)}
                  >
                    View
                  </button>
                </td>
              )}
            </tr>
          ))}

          {bookings.length === 0 && (
            <tr>
              <td
                colSpan={onSelect ? 7 : 6}
                className="empty"
              >
                No reservations match your filters.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}