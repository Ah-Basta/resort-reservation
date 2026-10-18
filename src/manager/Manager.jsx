import { useState } from "react";

import {
  addDays,
  downloadCSV,
  rooms,
  useResort,
} from "../shared/Store";

import {
  Field,
  Layout,
  PageHeading,
  ReservationTable,
} from "../shared/UI";

export default function Manager() {
  const { bookings, isAvailable } = useResort();

  const [view, setView] = useState("overview");
  const [reportDate, setReportDate] = useState("2026-11-07");
  const [status, setStatus] = useState("All");

  const newReservations = bookings.filter(
    (booking) => booking.createdAt === reportDate
  );

  const cancellations = bookings.filter(
    (booking) =>
      booking.status === "Cancelled" &&
      booking.cancelledAt === reportDate
  );

  const active = bookings.filter(
    (booking) => booking.status !== "Cancelled"
  );

  const availableCount = rooms.filter((room) =>
    isAvailable(
      room.id,
      reportDate,
      addDays(reportDate, 1),
      1
    )
  ).length;

  const reportRows = bookings.filter((booking) => {
    const dateMatches =
      booking.createdAt === reportDate ||
      booking.cancelledAt === reportDate;

    const statusMatches =
      status === "All" || booking.status === status;

    return dateMatches && statusMatches;
  });

  return (
    <Layout
      role="Manager"
      active={view}
      onNavigate={setView}
    >
      <PageHeading
        title={
          view === "overview"
            ? "Manager overview"
            : "Reservation reports"
        }
        subtitle="Monitor reservations, review availability, and export daily reports."
      />

      <section className="panel">
        <div className="filter-grid">
          <Field label="Report date">
            {(id) => (
              <input
                id={id}
                type="date"
                required
                value={reportDate}
                onChange={(event) => {
                  if (event.target.value) {
                    setReportDate(event.target.value);
                  }
                }}
              />
            )}
          </Field>

          <Field label="Status">
            {(id) => (
              <select
                id={id}
                value={status}
                onChange={(event) =>
                  setStatus(event.target.value)
                }
              >
                <option value="All">All statuses</option>
                <option>Confirmed</option>
                <option>Pending</option>
                <option>Cancelled</option>
              </select>
            )}
          </Field>

          <button
            className="button"
            onClick={() =>
              downloadCSV(
                reportRows,
                `reservation-report-${reportDate}.csv`
              )
            }
          >
            Download daily report
          </button>
        </div>

        <p className="hint">
          The daily report includes reservations created or
          cancelled on the selected date. Demo seed reservations
          were created on 7 Nov 2026.
        </p>
      </section>

      {view === "overview" && (
        <>
          <section
            className="metric-grid section-gap"
            aria-label="Reservation statistics"
          >
            {[
              [newReservations.length, "New reservations on date"],
              [cancellations.length, "Cancellations on date"],
              [active.length, "All non-cancelled reservations"],
              [
                `${availableCount}/${rooms.length}`,
                "Options available on date",
              ],
            ].map(([value, label]) => (
              <article className="panel metric" key={label}>
                <strong>{value}</strong>
                <span>{label}</span>
              </article>
            ))}
          </section>

          <section className="panel section-gap">
            <h2>Room & spot availability</h2>

            <div className="availability-overview">
              {rooms.map((room) => {
                const available = isAvailable(
                  room.id,
                  reportDate,
                  addDays(reportDate, 1),
                  1
                );

                return (
                  <article key={room.id}>
                    <div>
                      <h3>{room.name}</h3>

                      <small>
                        {room.type} · Up to {room.capacity} guests
                      </small>
                    </div>

                    <span
                      className={`badge ${
                        available ? "available" : "unavailable"
                      }`}
                    >
                      {available ? "Available" : "Blocked / booked"}
                    </span>
                  </article>
                );
              })}
            </div>
          </section>
        </>
      )}

      <section className="panel section-gap">
        <div className="section-title">
          <h2>Daily reservation report</h2>
          <span className="hint">
            {reportRows.length} matching reservations
          </span>
        </div>

        <ReservationTable bookings={reportRows} />
      </section>

      {view === "overview" && (
        <section className="panel section-gap">
          <div className="section-title">
            <h2>All reservations</h2>

            <button
              className="button secondary small"
              onClick={() =>
                downloadCSV(
                  bookings,
                  "all-reservations.csv"
                )
              }
            >
              Export all
            </button>
          </div>

          <ReservationTable bookings={bookings} />
        </section>
      )}
    </Layout>
  );
}