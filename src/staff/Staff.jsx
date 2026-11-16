import { useEffect, useState } from "react";

import { apiGet, apiPost } from "../auth/api";
import { formatDate, localToday } from "../shared/Store";
import {
  Field,
  Notice,
  PageHeading,
  ReservationTable,
} from "../shared/UI";

function mapReservation(row) {
  const [firstName, ...lastName] = row.guest_name.trim().split(/\s+/);
  return {
    ...row,
    id: row.reference_code,
    firstName,
    lastName: lastName.join(" "),
    roomId: String(row.accommodation_id),
    roomName: row.accommodation_name,
    arrival: row.starts_at.slice(0, 10),
    arrivalTime: row.starts_at.slice(11, 16),
    departure: row.ends_at.slice(0, 10),
    departureTime: row.ends_at.slice(11, 16),
    guests: Number(row.guest_count),
    status: row.status.charAt(0).toUpperCase() + row.status.slice(1),
  };
}

export default function Staff() {
  const [bookings, setBookings] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [nextStatus, setNextStatus] = useState("pending");
  const [arrival, setArrival] = useState("");
  const [arrivalTime, setArrivalTime] = useState("");
  const [departure, setDeparture] = useState("");
  const [departureTime, setDepartureTime] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function refreshReservations() {
    const response = await apiGet("staff/reservations");
    setBookings(response.reservations.map(mapReservation));
  }

  useEffect(() => {
    refreshReservations()
      .catch((problem) => setError(problem.message))
      .finally(() => setLoading(false));
  }, []);

  const selected = bookings.find((booking) => booking.id === selectedId);

  function selectReservation(id) {
    const booking = bookings.find((item) => item.id === id);
    setSelectedId(id);
    setNextStatus(booking.status.toLowerCase());
    setArrival(booking.arrival);
    setArrivalTime(booking.arrivalTime);
    setDeparture(booking.departure);
    setDepartureTime(booking.departureTime);
    setError("");
    setMessage("");
  }

  async function saveReservation(event) {
    event.preventDefault();
    setError("");
    setMessage("");
    setSaving(true);
    try {
      await apiPost(`reservations/${selected.id}/update`, {
        status: nextStatus,
        arrival,
        arrival_time: arrivalTime,
        departure,
        departure_time: departureTime,
      });
      await refreshReservations();
      setMessage(`Reservation ${selected.id} updated.`);
      setSelectedId(null);
    } catch (problem) {
      setError(problem.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeading
        title="Reservation management"
        subtitle="Review booking requests, contact guests, update dates, and confirm or cancel reservations."
      />
      {message && <Notice>{message}</Notice>}
      {error && <Notice error>{error}</Notice>}
      <section className="panel">
        <h2>Reservations</h2>
        {loading ? (
          <p>Loading reservations…</p>
        ) : (
          <ReservationTable bookings={bookings} onSelect={selectReservation} />
        )}
      </section>

      {selected && (
        <section className="panel section-gap">
          <div className="section-title">
            <h2>Reservation {selected.id}</h2>
            <button
              className="button secondary small"
              type="button"
              onClick={() => setSelectedId(null)}
            >
              Close details
            </button>
          </div>
          <p><strong>Guest:</strong> {selected.firstName} {selected.lastName}</p>
          <p><strong>Email:</strong> {selected.guest_email}</p>
          <p><strong>Phone:</strong> {selected.guest_phone}</p>
          <p><strong>Accommodation:</strong> {selected.roomName}</p>
          <form className="form-grid" onSubmit={saveReservation}>
            <Field label="Reservation status">
              {(id) => (
                <select
                  id={id}
                  value={nextStatus}
                  onChange={(event) => setNextStatus(event.target.value)}
                >
                  <option value="pending">Pending</option>
                  <option value="confirmed">Confirmed</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              )}
            </Field>
            <Field label="Arrival date">
              {(id) => (
                <input
                  id={id}
                  type="date"
                  min={nextStatus === "cancelled" ? undefined : localToday()}
                  value={arrival}
                  required
                  onChange={(event) => setArrival(event.target.value)}
                />
              )}
            </Field>
            <Field label="Arrival time">
              {(id) => (
                <input
                  id={id}
                  type="time"
                  value={arrivalTime}
                  required
                  onChange={(event) => setArrivalTime(event.target.value)}
                />
              )}
            </Field>
            <Field label="Departure date">
              {(id) => (
                <input
                  id={id}
                  type="date"
                  min={arrival}
                  value={departure}
                  required
                  onChange={(event) => setDeparture(event.target.value)}
                />
              )}
            </Field>
            <Field label="Departure time">
              {(id) => (
                <input
                  id={id}
                  type="time"
                  value={departureTime}
                  required
                  onChange={(event) => setDepartureTime(event.target.value)}
                />
              )}
            </Field>
            <div className="actions">
              <button className="button" type="submit" disabled={saving}>
                {saving ? "Saving…" : "Save reservation"}
              </button>
            </div>
          </form>
          <p className="hint">
            Current schedule: {formatDate(selected.arrival)} at {selected.arrivalTime}
            {" – "}{formatDate(selected.departure)} at {selected.departureTime}
          </p>
        </section>
      )}
    </>
  );
}
