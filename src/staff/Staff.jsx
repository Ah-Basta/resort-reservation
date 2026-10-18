import { useState } from "react";
import {
  addDays,
  roomById,
  rooms,
  useResort,
} from "../shared/Store";

import {
  BookingDetails,
  Field,
  Layout,
  Notice,
  PageHeading,
  ReservationTable,
} from "../shared/UI";

function AvailabilityEditor() {
  const {
    availability,
    isAvailable,
    saveAvailability,
  } = useResort();

  const [date, setDate] = useState("2026-11-07");
  const [draft, setDraft] = useState({});
  const [message, setMessage] = useState("");

  function currentValue(roomId) {
    return (
      draft[roomId] ??
      availability[`${date}:${roomId}`] ??
      "Available"
    );
  }

  function submit(event) {
    event.preventDefault();

    saveAvailability(
      date,
      Object.fromEntries(
        rooms.map((room) => [
          room.id,
          currentValue(room.id),
        ])
      )
    );

    setDraft({});
    setMessage(`Availability settings saved for ${date}.`);
  }

  return (
    <section className="panel">
      <h2>Room & spot availability</h2>

      <p className="hint">
        Manual settings apply only to the selected date.
        Existing reservations still block availability.
      </p>

      {message && <Notice>{message}</Notice>}

      <form onSubmit={submit} className="stack">
        <Field label="Availability date">
          {(id) => (
            <input
              id={id}
              type="date"
              value={date}
              required
              onChange={(event) => {
                setDate(event.target.value);
                setDraft({});
                setMessage("");
              }}
            />
          )}
        </Field>

        {rooms.map((room) => {
          const bookable = isAvailable(
            room.id,
            date,
            addDays(date, 1),
            1
          );

          return (
            <div className="availability-row" key={room.id}>
              <div>
                <strong>{room.name}</strong>
                <small>
                  Current result:{" "}
                  {bookable ? "Available" : "Blocked / booked"}
                </small>
              </div>

              <Field label={`${room.name} setting`}>
                {(id) => (
                  <select
                    id={id}
                    value={currentValue(room.id)}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        [room.id]: event.target.value,
                      }))
                    }
                  >
                    <option>Available</option>
                    <option>Unavailable</option>
                    <option>Maintenance</option>
                  </select>
                )}
              </Field>
            </div>
          );
        })}

        <div>
          <button className="button" type="submit">
            Save updates
          </button>
        </div>
      </form>
    </section>
  );
}

export default function Staff() {
  const { bookings, updateStatus } = useResort();

  const [view, setView] = useState("reservations");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("All");
  const [filters, setFilters] = useState({
    query: "",
    status: "All",
  });

  const [selectedId, setSelectedId] = useState(null);
  const [nextStatus, setNextStatus] = useState("Confirmed");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const filtered = bookings.filter((booking) => {
    const text = [
      booking.id,
      booking.firstName,
      booking.lastName,
      roomById(booking.roomId)?.name,
    ]
      .join(" ")
      .toLowerCase();

    return (
      text.includes(filters.query.toLowerCase()) &&
      (
        filters.status === "All" ||
        booking.status === filters.status
      )
    );
  });

  const selected = bookings.find(
    (booking) => booking.id === selectedId
  );

  function selectReservation(id) {
    const booking = bookings.find((item) => item.id === id);

    setSelectedId(id);
    setNextStatus(booking.status);
    setMessage("");
    setError("");
  }

  function saveStatus(event) {
    event.preventDefault();

    try {
      updateStatus(selectedId, nextStatus);
      setMessage("Reservation status updated.");
      setError("");
    } catch (problem) {
      setError(problem.message);
    }
  }

  return (
    <Layout
      role="Staff"
      active={view}
      onNavigate={(next) => {
        setView(next);
        setSelectedId(null);
        setError("");
        setMessage("");
      }}
    >
      <PageHeading
        title={
          view === "reservations"
            ? "Reservation management"
            : "Availability management"
        }
        subtitle="Review reservations and maintain room and spot availability."
      />

      {message && <Notice>{message}</Notice>}
      {error && <Notice error>{error}</Notice>}

      {view === "reservations" && (
        <>
          <section className="panel">
            <h2>Reservations</h2>

            <form
              className="filter-grid"
              onSubmit={(event) => {
                event.preventDefault();
                setFilters({ query, status });
              }}
            >
              <Field label="Search">
                {(id) => (
                  <input
                    id={id}
                    type="search"
                    placeholder="Guest name or booking reference"
                    value={query}
                    onChange={(event) =>
                      setQuery(event.target.value)
                    }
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
                className="button secondary"
                type="submit"
              >
                Apply filters
              </button>
            </form>

            <ReservationTable
              bookings={filtered}
              onSelect={selectReservation}
            />
          </section>

          {selected && (
            <section className="panel section-gap">
              <div className="section-title">
                <h2>Reservation {selected.id}</h2>

                <button
                  className="button secondary small"
                  onClick={() => setSelectedId(null)}
                >
                  Close details
                </button>
              </div>

              <BookingDetails booking={selected} />

              <p>
                <strong>Email:</strong> {selected.email}
              </p>

              <p>
                <strong>Mobile:</strong> {selected.phone}
              </p>

              <p>
                <strong>Special requests:</strong>{" "}
                {selected.requests || "None"}
              </p>

              <form
                className="inline-form"
                onSubmit={saveStatus}
              >
                <Field label="Reservation status">
                  {(id) => (
                    <select
                      id={id}
                      value={nextStatus}
                      onChange={(event) =>
                        setNextStatus(event.target.value)
                      }
                    >
                      <option>Confirmed</option>
                      <option>Pending</option>
                      <option>Cancelled</option>
                    </select>
                  )}
                </Field>

                <button className="button" type="submit">
                  Update status
                </button>
              </form>
            </section>
          )}

          <div className="section-gap">
            <AvailabilityEditor />
          </div>
        </>
      )}

      {view === "availability" && (
        <AvailabilityEditor />
      )}
    </Layout>
  );
}