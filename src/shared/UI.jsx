import { useId } from "react";
import {
  formatDate,
  roomById,
  useResort,
} from "./Store";

export function Layout({
  children,
  role = "Guest",
  active,
  onNavigate,
  mobile = false,
  workspaceName = "Sign in or sign up",
  accountName,
}) {
  const { storageError } = useResort();

  const items =
    role === "Guest"
      ? []
      : role === "Staff"
        ? [
            ["reservations", "Reservations"],
            ["availability", "Availability"],
          ]
        : [
            ["manage", "Manage"],
            ["reports", "Reports"],
          ];

  return (
    <div className={mobile ? "app phone-app" : "app"}>
      <header className={`site-header${role === "Guest" ? " sticky-header" : ""}`}>
        <div className="header-inner">
          <a className="brand" href="#/guest">
            <strong>Resort Online Reservation</strong>
            <span>and Booking System</span>
          </a>

          {items.length > 0 && (
            <nav aria-label={`${role} navigation`}>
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

          {workspaceName &&
            (role === "Guest" ? (
              <a
                className="workspace-name account-link"
                href="#/guest-login"
                aria-label={`Open account settings for ${accountName || workspaceName}`}
                title={accountName || workspaceName}
              >
                {workspaceName}
              </a>
            ) : (
              <span className="workspace-name">
                {role === "Guest" ? workspaceName : `${role} workspace`}
              </span>
            ))}
        </div>
      </header>

      <main className="main">
        {storageError && (
          <Notice>{storageError}</Notice>
        )}

        {children}
      </main>
    </div>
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
}) {
  return (
    <div className="table-scroll">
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