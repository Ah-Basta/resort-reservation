import { useEffect, useState } from "react";

import { apiGet, apiPost } from "../auth/api";
import { formatDate, localToday } from "../shared/Store";
import {
  Field,
  Modal,
  Notice,
  PageHeading,
  ReservationTable,
} from "../shared/UI";
import ReservationPayments from "../shared/ReservationPayments";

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

function formatScheduleTime(value) {
  return value
    ? `${formatDate(value.slice(0, 10))} ${value.slice(11, 16)}`
    : "—";
}

export default function Staff({ view = "reservations" }) {
  const [bookings, setBookings] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [nextStatus, setNextStatus] = useState("pending");
  const [arrival, setArrival] = useState("");
  const [arrivalTime, setArrivalTime] = useState("");
  const [departure, setDeparture] = useState("");
  const [departureTime, setDepartureTime] = useState("");
  const [discountPercent, setDiscountPercent] = useState("0");
  const [refundReason, setRefundReason] = useState("owner_fault");
  const [loading, setLoading] = useState(true);
  const [roomsLoading, setRoomsLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [roomsError, setRoomsError] = useState("");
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

  useEffect(() => {
    if (view !== "manage") return undefined;
    let active = true;

    async function refreshRoomReadiness() {
      try {
        const response = await apiGet("staff/room-readiness");
        if (active) {
          setRooms(response.rooms);
          setRoomsError("");
        }
      } catch (problem) {
        if (active) setRoomsError(problem.message);
      } finally {
        if (active) setRoomsLoading(false);
      }
    }

    refreshRoomReadiness();
    const intervalId = window.setInterval(refreshRoomReadiness, 60000);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [view]);

  const selected = bookings.find((booking) => booking.id === selectedId);

  function selectReservation(id) {
    const booking = bookings.find((item) => item.id === id);
    setSelectedId(id);
    setNextStatus(booking.status.toLowerCase());
    setArrival(booking.arrival);
    setArrivalTime(booking.arrivalTime);
    setDeparture(booking.departure);
    setDepartureTime(booking.departureTime);
    setDiscountPercent(String(booking.discount_percent || 0));
    setRefundReason(booking.refund_reason || "owner_fault");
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
        discount_percent: discountPercent,
        refund_reason: nextStatus === "cancelled" ? refundReason : null,
      });
      await refreshReservations();
      window.dispatchEvent(new Event("reservation-status-updated"));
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
      {view === "manage" ? (
        <>
          <PageHeading
            title="Room readiness"
            subtitle="See which rooms are in use, available, or under maintenance, and when they are scheduled for use."
          />
          {roomsError && <Notice error>{roomsError}</Notice>}
          <section className="panel">
            <h2>Room and spot schedule</h2>
            {roomsLoading ? (
              <p>Loading room schedule…</p>
            ) : (
              <div className="table-scroll">
                <table>
                  <caption className="sr-only">Room readiness and scheduled use</caption>
                  <thead>
                    <tr>
                      <th scope="col">Room or spot</th>
                      <th scope="col">Status</th>
                      <th scope="col">Schedule</th>
                      <th scope="col">Starts</th>
                      <th scope="col">Ends</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rooms.map((room) => (
                      <tr key={room.id}>
                        <th scope="row">{room.name}</th>
                        <td>
                          <span className={`badge ${room.readiness_status === "maintenance" ? "unavailable" : room.readiness_status.replace("_", "-")}`}>
                            {room.readiness_status === "in_use"
                              ? "In use"
                              : room.readiness_status === "maintenance"
                                ? "Maintenance"
                                : "Available"}
                          </span>
                        </td>
                        <td>
                          {room.schedule_label
                            ? `${room.schedule_label}${room.schedule_status ? ` (${room.schedule_status})` : ""}`
                            : "No upcoming booking"}
                        </td>
                        <td>{formatScheduleTime(room.starts_at)}</td>
                        <td>{formatScheduleTime(room.ends_at)}</td>
                      </tr>
                    ))}
                    {rooms.length === 0 && (
                      <tr>
                        <td colSpan="5" className="empty">No active rooms or spots.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : (
        <>
          <PageHeading
            title="Reservation management"
            subtitle="Review booking requests, contact guests, update dates, and confirm or cancel reservations."
          />
      {message && <Notice>{message}</Notice>}
      {!selected && error && <Notice error>{error}</Notice>}
      <section className="panel">
        <h2>Reservations</h2>
        {loading ? (
          <p>Loading reservations…</p>
        ) : (
          <ReservationTable bookings={bookings} onSelect={selectReservation} />
        )}
      </section>

      {selected && (
        <Modal
          title={`Reservation ${selected.id}`}
          className="reservation-edit-dialog"
          onClose={() => setSelectedId(null)}
        >
          {error && <Notice error>{error}</Notice>}
          <p><strong>Guest:</strong> {selected.firstName} {selected.lastName}</p>
          <p><strong>Email:</strong> {selected.guest_email}</p>
          <p><strong>Phone:</strong> {selected.guest_phone}</p>
          <p><strong>Accommodation:</strong> {selected.roomName}</p>
          {selected.add_ons?.length > 0 && (
            <p>
              <strong>Add-ons:</strong>{" "}
              {selected.add_ons.map((addon) =>
                `${addon.name} x${addon.quantity} (${new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", maximumFractionDigits: 2 }).format(addon.line_total)})`
              ).join(", ")}
            </p>
          )}
          <p>
            <strong>Total:</strong>{" "}
            {new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", maximumFractionDigits: 2 }).format(selected.total_price)}
          </p>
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
            {nextStatus === "confirmed" && (
              <>
                <Field label="Discount percentage">
                  {(id) => (
                    <input
                      id={id}
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      value={discountPercent}
                      onChange={(event) => setDiscountPercent(event.target.value)}
                    />
                  )}
                </Field>
                <p className="hint">Any verified amount above the discounted total is simulated as refunded to the guest account.</p>
              </>
            )}
            {nextStatus === "cancelled" && (
              <>
                <Field label="Cancellation reason and refund policy">
                  {(id) => (
                    <select
                      id={id}
                      value={refundReason}
                      onChange={(event) => setRefundReason(event.target.value)}
                    >
                      <option value="owner_fault">Resort cancellation (100% refund)</option>
                      <option value="guest_request">Guest request (85% refund, 15% fee)</option>
                    </select>
                  )}
                </Field>
                <p className="hint">Prototype refunds are simulated from verified receipts. Guest-request cancellations retain a 15% inconvenience fee.</p>
              </>
            )}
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
          <ReservationPayments reservation={selected} onUpdated={refreshReservations} />
        </Modal>
      )}
        </>
      )}
    </>
  );
}
