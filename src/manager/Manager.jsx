import { useEffect, useState } from "react";

import {
  addDays,
  downloadCSV,
  localToday,
} from "../shared/Store";
import { apiGet, apiPost, apiPostForm } from "../auth/api";

import {
  Field,
  Layout,
  Notice,
  PageHeading,
  ReservationTable,
} from "../shared/UI";

function dashboardReservation(row) {
  const [firstName, ...lastNameParts] = row.guest_name.trim().split(/\s+/);
  return {
    id: row.reference_code,
    firstName,
    lastName: lastNameParts.join(" "),
    guestEmail: row.guest_email,
    guestPhone: row.guest_phone,
    roomId: String(row.accommodation_id),
    roomName: row.accommodation_name,
    arrival: row.starts_at.slice(0, 10),
    arrivalTime: row.starts_at.slice(11, 16),
    departure: row.ends_at.slice(0, 10),
    departureTime: row.ends_at.slice(11, 16),
    guests: Number(row.guest_count),
    status: row.status
      .split("_")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" "),
    createdAt: row.created_at.slice(0, 10),
    cancelledAt: row.cancelled_at ? row.cancelled_at.slice(0, 10) : null,
  };
}

export default function Manager({
  role = "Manager",
  view = "manage",
  onNavigate,
  children,
}) {
  const [bookings, setBookings] = useState([]);
  const [accommodations, setAccommodations] = useState([]);
  const [categories, setCategories] = useState([]);
  const [addingAccommodation, setAddingAccommodation] = useState(false);
  const [editingAccommodationId, setEditingAccommodationId] = useState(null);
  const [accommodationImage, setAccommodationImage] = useState(null);
  const [imageInputKey, setImageInputKey] = useState(0);
  const [inventoryNotice, setInventoryNotice] = useState("");
  const [inventoryError, setInventoryError] = useState("");
  const [accommodationForm, setAccommodationForm] = useState({
    name: "",
    description: "",
    type_id: "",
    capacity: "1",
    price: "",
    pricing_unit: "night",
    is_public: true,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reportDate, setReportDate] = useState(localToday);
  const [status, setStatus] = useState("All");
  const [selectedReservationId, setSelectedReservationId] = useState(null);
  const [reservationForm, setReservationForm] = useState(null);
  const [reservationNotice, setReservationNotice] = useState("");
  const [reservationError, setReservationError] = useState("");
  const [savingReservation, setSavingReservation] = useState(false);

  async function refreshDashboard() {
    const { reservations, accommodations: inventory, categories: types } =
      await apiGet("manager/dashboard");
    setBookings(reservations.map(dashboardReservation));
    setAccommodations(inventory);
    setCategories(types);
  }

  useEffect(() => {
    refreshDashboard()
      .then(() => setError(""))
      .catch((problem) => setError(problem.message))
      .finally(() => setLoading(false));
  }, []);

  function beginEditAccommodation(accommodation) {
    setAddingAccommodation(true);
    setEditingAccommodationId(accommodation.id);
    setAccommodationImage(null);
    setImageInputKey((key) => key + 1);
    setAccommodationForm({
      name: accommodation.name,
      description: accommodation.description || "",
      type_id: String(accommodation.type_id),
      capacity: String(accommodation.capacity),
      price: String(accommodation.price),
      pricing_unit: accommodation.pricing_unit,
      is_public: Boolean(Number(accommodation.is_public)),
    });
    setInventoryError("");
    setInventoryNotice("");
  }

  function beginEditReservation(booking) {
    setSelectedReservationId(booking.id);
    setReservationForm({
      status: booking.status.toLowerCase(),
      arrival: booking.arrival,
      arrival_time: booking.arrivalTime,
      departure: booking.departure,
      departure_time: booking.departureTime,
    });
    setReservationError("");
    setReservationNotice("");
  }

  async function saveReservation(event) {
    event.preventDefault();
    setReservationError("");
    setReservationNotice("");
    setSavingReservation(true);
    try {
      await apiPost(
        `reservations/${selectedReservationId}/update`,
        reservationForm
      );
      await refreshDashboard();
      setSelectedReservationId(null);
      setReservationForm(null);
      setReservationNotice(`Reservation ${selectedReservationId} updated.`);
    } catch (problem) {
      setReservationError(problem.message);
    } finally {
      setSavingReservation(false);
    }
  }

  async function addAccommodation(event) {
    event.preventDefault();
    setInventoryError("");
    setInventoryNotice("");
    if (accommodations.some(
      (accommodation) =>
        accommodation.name.trim().toLocaleLowerCase() ===
        accommodationForm.name.trim().toLocaleLowerCase()
    )) {
      setInventoryError("An accommodation already uses that name. Choose a different name.");
      return;
    }
    const category = categories.find(
      (item) => String(item.id) === accommodationForm.type_id
    );
    const visibility = accommodationForm.is_public ? "public" : "private";
    if (!window.confirm(
      `Add ${accommodationForm.name.trim()} as a ${category?.name || "selected"} accommodation (${visibility})?`
    )) {
      return;
    }

    const formData = new FormData();
    formData.set("name", accommodationForm.name.trim());
    formData.set("description", accommodationForm.description);
    formData.set("type_id", accommodationForm.type_id);
    formData.set("capacity", accommodationForm.capacity);
    formData.set("price", accommodationForm.price);
    formData.set("pricing_unit", accommodationForm.pricing_unit);
    formData.set("is_public", accommodationForm.is_public ? "1" : "0");
    formData.set("confirm", "1");
    if (accommodationImage) formData.set("image", accommodationImage);

    try {
      const response = await apiPostForm("manager/accommodations", formData);
      setInventoryNotice(response.message);
      setAccommodationForm({
        name: "",
        description: "",
        type_id: "",
        capacity: "1",
        price: "",
        pricing_unit: "night",
        is_public: true,
      });
      setAccommodationImage(null);
      setImageInputKey((key) => key + 1);
      await refreshDashboard();
    } catch (problem) {
      setInventoryError(problem.message);
    }
  }

  async function saveAccommodation(event) {
    event.preventDefault();
    setInventoryError("");
    setInventoryNotice("");
    const category = categories.find(
      (item) => String(item.id) === accommodationForm.type_id
    );
    if (accommodations.some(
      (accommodation) =>
        accommodation.id !== editingAccommodationId &&
        accommodation.name.trim().toLocaleLowerCase() ===
          accommodationForm.name.trim().toLocaleLowerCase()
    )) {
      setInventoryError("An accommodation already uses that name. Choose a different name.");
      return;
    }
    const action = `Save changes to ${accommodationForm.name.trim()} (${category?.name || "selected category"}, ${accommodationForm.is_public ? "public" : "private"})?`;
    if (!window.confirm(action)) return;

    const formData = new FormData();
    formData.set("name", accommodationForm.name.trim());
    formData.set("description", accommodationForm.description);
    formData.set("type_id", accommodationForm.type_id);
    formData.set("capacity", accommodationForm.capacity);
    formData.set("price", accommodationForm.price);
    formData.set("pricing_unit", accommodationForm.pricing_unit);
    formData.set("is_public", accommodationForm.is_public ? "1" : "0");
    formData.set("confirm", "1");
    if (accommodationImage) formData.set("image", accommodationImage);

    try {
      const response = await apiPostForm(
        `manager/accommodations/${editingAccommodationId}/update`,
        formData
      );
      setInventoryNotice(response.message);
      setEditingAccommodationId(null);
      setAccommodationImage(null);
      setImageInputKey((key) => key + 1);
      setAddingAccommodation(false);
      await refreshDashboard();
    } catch (problem) {
      setInventoryError(problem.message);
    }
  }

  async function changeVisibility(accommodation) {
    const nextIsPublic = !Boolean(Number(accommodation.is_public));
    const action = nextIsPublic
      ? `Make ${accommodation.name} publicly visible and bookable?`
      : `Make ${accommodation.name} private? Guests will no longer see or book it.`;
    if (!window.confirm(action)) return;

    setInventoryError("");
    setInventoryNotice("");
    try {
      const response = await apiPost(
        `manager/accommodations/${accommodation.id}/visibility`,
        { is_public: nextIsPublic, confirm: true }
      );
      setInventoryNotice(response.message);
      await refreshDashboard();
    } catch (problem) {
      setInventoryError(problem.message);
    }
  }

  async function removeAccommodation(accommodation) {
    if (!window.confirm(
      `Remove ${accommodation.name} from the public booking list? Existing reservation history will be preserved.`
    )) {
      return;
    }

    setInventoryError("");
    setInventoryNotice("");
    try {
      const response = await apiPost(
        `manager/accommodations/${accommodation.id}/remove`,
        { confirm: true }
      );
      setInventoryNotice(response.message);
      await refreshDashboard();
    } catch (problem) {
      setInventoryError(problem.message);
    }
  }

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
  const nextDate = addDays(reportDate, 1);
  const availableCount = accommodations.filter((accommodation) => {
    if (
      accommodation.operational_status !== "active" ||
      !Number(accommodation.is_public)
    ) return false;
    return !bookings.some(
      (booking) =>
        booking.roomId === String(accommodation.id) &&
        booking.status === "Confirmed" &&
        booking.arrival < nextDate &&
        booking.departure > reportDate
    );
  }).length;

  const reportRows = bookings.filter((booking) => {
    const dateMatches =
      booking.createdAt === reportDate ||
      booking.cancelledAt === reportDate;
    const statusMatches =
      status === "All" || booking.status === status;
    return dateMatches && statusMatches;
  });
  const selectedReservation = bookings.find(
    (booking) => booking.id === selectedReservationId
  );

  return (
    <Layout
      role={role}
      active={view}
      onNavigate={onNavigate}
    >
      <PageHeading
        title={view === "manage" ? "Manage resort system" : "Reports"}
        subtitle={
          view === "manage"
            ? "Manage accounts, sign-up blocks, and room availability."
            : "Review manager activity and reservation reports."
        }
      />

      {children}
      {error && <Notice error>{error}</Notice>}
      {reservationNotice && <Notice>{reservationNotice}</Notice>}
      {reservationError && <Notice error>{reservationError}</Notice>}
      {loading && <p>Loading reservation data…</p>}

      {!loading && !error && (
        <>
          {view === "reports" && <section className="panel">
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
                    <option>Completed</option>
                    <option>No show</option>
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
              Reports include reservations stored in the resort database,
              not browser demo data.
            </p>
          </section>}

          {view === "reports" && (
            <section className="section-gap">
              <h2>Manager overview</h2>
              <div className="metric-grid" aria-label="Manager overview">
                {[
                  [newReservations.length, "New reservations on date"],
                  [cancellations.length, "Cancellations on date"],
                  [active.length, "All non-cancelled reservations"],
                  [
                    `${availableCount}/${accommodations.length}`,
                    "Options available on date",
                  ],
                ].map(([value, label]) => (
                  <article className="panel metric" key={label}>
                    <strong>{value}</strong>
                    <span>{label}</span>
                  </article>
                ))}
              </div>
            </section>
          )}

          {view === "manage" && (
            <section className="panel section-gap">
                <div className="section-title">
                  <div>
                    <h2>Room & spot availability</h2>
                    <p>Add listings, control public visibility, or remove an accommodation.</p>
                  </div>
                  <button
                    className="button small"
                    type="button"
                    onClick={() => {
                      setAddingAccommodation((show) => !show);
                      setEditingAccommodationId(null);
                      setAccommodationImage(null);
                      setImageInputKey((key) => key + 1);
                      setAccommodationForm({
                        name: "",
                        description: "",
                        type_id: "",
                        capacity: "1",
                        price: "",
                        pricing_unit: "night",
                        is_public: true,
                      });
                      setInventoryError("");
                      setInventoryNotice("");
                    }}
                  >
                    {addingAccommodation ? "Cancel" : "Add room or spot"}
                  </button>
                </div>
                {inventoryError && <Notice error>{inventoryError}</Notice>}
                {inventoryNotice && <Notice>{inventoryNotice}</Notice>}
                {addingAccommodation && (
                  <form
                    className="stack accommodation-form"
                    onSubmit={editingAccommodationId ? saveAccommodation : addAccommodation}
                  >
                    <h3>
                      {editingAccommodationId
                        ? "Edit accommodation"
                        : "Add room or spot"}
                    </h3>
                    <Field label="Name">
                      {(id) => (
                        <input
                          id={id}
                          maxLength="150"
                          required
                          value={accommodationForm.name}
                          onChange={(event) =>
                            setAccommodationForm({
                              ...accommodationForm,
                              name: event.target.value,
                            })
                          }
                        />
                      )}
                    </Field>
                    <Field label="Description">
                      {(id) => (
                        <textarea
                          id={id}
                          maxLength="5000"
                          rows="3"
                          value={accommodationForm.description}
                          onChange={(event) =>
                            setAccommodationForm({
                              ...accommodationForm,
                              description: event.target.value,
                            })
                          }
                        />
                      )}
                    </Field>
                    <div className="filter-grid">
                      <Field label="Category">
                        {(id) => (
                          <select
                            id={id}
                            required
                            value={accommodationForm.type_id}
                            onChange={(event) =>
                              setAccommodationForm({
                                ...accommodationForm,
                                type_id: event.target.value,
                              })
                            }
                          >
                            <option value="">Choose category</option>
                            {categories.map((category) => (
                              <option key={category.id} value={category.id}>
                                {category.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </Field>
                      <Field label="Maximum guests">
                        {(id) => (
                          <input
                            id={id}
                            type="number"
                            min="1"
                            max="100"
                            step="1"
                            required
                            value={accommodationForm.capacity}
                            onChange={(event) =>
                              setAccommodationForm({
                                ...accommodationForm,
                                capacity: event.target.value,
                              })
                            }
                          />
                        )}
                      </Field>
                      <Field label="Price">
                        {(id) => (
                          <input
                            id={id}
                            type="number"
                            min="0"
                            max="99999999.99"
                            step="0.01"
                            required
                            value={accommodationForm.price}
                            onChange={(event) =>
                              setAccommodationForm({
                                ...accommodationForm,
                                price: event.target.value,
                              })
                            }
                          />
                        )}
                      </Field>
                      <Field label="Price charged per">
                        {(id) => (
                          <select
                            id={id}
                            value={accommodationForm.pricing_unit}
                            onChange={(event) =>
                              setAccommodationForm({
                                ...accommodationForm,
                                pricing_unit: event.target.value,
                              })
                            }
                          >
                            <option value="night">Night</option>
                            <option value="day">Day</option>
                          </select>
                        )}
                      </Field>
                      <Field label="Listing visibility">
                        {(id) => (
                          <select
                            id={id}
                            value={accommodationForm.is_public ? "public" : "private"}
                            onChange={(event) =>
                              setAccommodationForm({
                                ...accommodationForm,
                                is_public: event.target.value === "public",
                              })
                            }
                          >
                            <option value="public">Public</option>
                            <option value="private">Private</option>
                          </select>
                        )}
                      </Field>
                      <Field label="Accommodation image (JPEG, PNG, or WebP; max 5 MB)">
                        {(id) => (
                          <input
                            key={imageInputKey}
                            id={id}
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            onChange={(event) => {
                              const file = event.target.files?.[0] || null;
                              if (
                                file &&
                                (!["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
                                  file.size > 5 * 1024 * 1024)
                              ) {
                                setInventoryError(
                                  "Choose a JPEG, PNG, or WebP image under 5 MB."
                                );
                                event.target.value = "";
                                setAccommodationImage(null);
                                return;
                              }
                              setInventoryError("");
                              setAccommodationImage(file);
                            }}
                          />
                        )}
                      </Field>
                      {editingAccommodationId && (
                        <div className="accommodation-image-preview">
                          <span>Current image</span>
                          {accommodations.find(
                            (item) => item.id === editingAccommodationId
                          )?.image ? (
                            <img
                              src={accommodations.find(
                                (item) => item.id === editingAccommodationId
                              ).image}
                              alt={`Current image for ${accommodationForm.name}`}
                            />
                          ) : (
                            <span>No image uploaded</span>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="inline-form">
                      <button className="button" type="submit">
                        {editingAccommodationId
                          ? "Save accommodation"
                          : "Add accommodation"}
                      </button>
                      <button
                        className="button secondary"
                        type="button"
                        onClick={() => {
                          setAddingAccommodation(false);
                          setEditingAccommodationId(null);
                          setAccommodationImage(null);
                          setImageInputKey((key) => key + 1);
                          setInventoryError("");
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
                <div className="availability-overview">
                  {accommodations.map((accommodation) => {
                    const booked = bookings.some(
                      (booking) =>
                        booking.roomId === String(accommodation.id) &&
                        booking.status === "Confirmed" &&
                        booking.arrival < nextDate &&
                        booking.departure > reportDate
                    );
                    const available =
                      accommodation.operational_status === "active" &&
                      Number(accommodation.is_public) &&
                      !booked;
                    return (
                      <article key={accommodation.id}>
                        <div>
                          <h3>{accommodation.name}</h3>
                          <small>
                            {accommodation.category} · Up to{" "}
                            {accommodation.capacity} guests · ₱
                            {Number(accommodation.price).toLocaleString("en-PH")} /{" "}
                            {accommodation.pricing_unit}
                          </small>
                          <small>
                            {Number(accommodation.is_public)
                              ? "Public listing"
                              : "Private listing"}
                            {accommodation.operational_status === "inactive" &&
                              " · Removed"}
                          </small>
                        </div>
                        <span
                          className={`badge ${
                            available ? "available" : "unavailable"
                          }`}
                        >
                          {available
                            ? "Available"
                            : accommodation.operational_status !== "active"
                              ? accommodation.operational_status
                              : !Number(accommodation.is_public)
                                ? "Private"
                              : "Booked"}
                        </span>
                        {accommodation.operational_status !== "inactive" && (
                          <div className="accommodation-actions">
                            <button
                              className="button secondary small"
                              type="button"
                              onClick={() => beginEditAccommodation(accommodation)}
                            >
                              Edit
                            </button>
                            <button
                              className="button secondary small"
                              type="button"
                              onClick={() => changeVisibility(accommodation)}
                            >
                              {Number(accommodation.is_public)
                                ? "Make private"
                                : "Make public"}
                            </button>
                            <button
                              className="button danger small"
                              type="button"
                              onClick={() => removeAccommodation(accommodation)}
                            >
                              Remove
                            </button>
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
            </section>
          )}

          {view === "reports" && <section className="panel section-gap">
            <div className="section-title">
              <h2>Daily reservation report</h2>
              <span className="hint">
                {reportRows.length} matching reservations
              </span>
            </div>
            <ReservationTable
              bookings={reportRows}
              onSelect={(id) => {
                const booking = bookings.find((item) => item.id === id);
                if (booking) beginEditReservation(booking);
              }}
            />
          </section>}

          {view === "reports" && (
            <section className="panel section-gap">
              <div className="section-title">
                <h2>All reservations</h2>
                <button
                  className="button secondary small"
                  onClick={() =>
                    downloadCSV(bookings, "all-reservations.csv")
                  }
                >
                  Export all
                </button>
              </div>
              <ReservationTable
                bookings={bookings}
                onSelect={(id) => {
                  const booking = bookings.find((item) => item.id === id);
                  if (booking) beginEditReservation(booking);
                }}
              />
            </section>
          )}

          {reservationForm && (
            <section className="panel section-gap">
              <div className="section-title">
                <h2>Update reservation {selectedReservationId}</h2>
                <button
                  className="button secondary small"
                  type="button"
                  onClick={() => {
                    setSelectedReservationId(null);
                    setReservationForm(null);
                  }}
                >
                  Close
                </button>
              </div>
              {selectedReservation && (
                <div className="section-gap">
                  <p><strong>Guest:</strong> {selectedReservation.firstName} {selectedReservation.lastName}</p>
                  <p><strong>Email:</strong> {selectedReservation.guestEmail}</p>
                  <p><strong>Phone:</strong> {selectedReservation.guestPhone}</p>
                  <p><strong>Accommodation:</strong> {selectedReservation.roomName}</p>
                </div>
              )}
              <form className="form-grid" onSubmit={saveReservation}>
                <Field label="Reservation status">
                  {(id) => (
                    <select
                      id={id}
                      value={reservationForm.status}
                      onChange={(event) => setReservationForm((form) => ({
                        ...form,
                        status: event.target.value,
                      }))}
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
                      min={reservationForm.status === "cancelled" ? undefined : localToday()}
                      value={reservationForm.arrival}
                      required
                      onChange={(event) => setReservationForm((form) => ({
                        ...form,
                        arrival: event.target.value,
                      }))}
                    />
                  )}
                </Field>
                <Field label="Arrival time">
                  {(id) => (
                    <input
                      id={id}
                      type="time"
                      value={reservationForm.arrival_time}
                      required
                      onChange={(event) => setReservationForm((form) => ({
                        ...form,
                        arrival_time: event.target.value,
                      }))}
                    />
                  )}
                </Field>
                <Field label="Departure date">
                  {(id) => (
                    <input
                      id={id}
                      type="date"
                      min={reservationForm.arrival}
                      value={reservationForm.departure}
                      required
                      onChange={(event) => setReservationForm((form) => ({
                        ...form,
                        departure: event.target.value,
                      }))}
                    />
                  )}
                </Field>
                <Field label="Departure time">
                  {(id) => (
                    <input
                      id={id}
                      type="time"
                      value={reservationForm.departure_time}
                      required
                      onChange={(event) => setReservationForm((form) => ({
                        ...form,
                        departure_time: event.target.value,
                      }))}
                    />
                  )}
                </Field>
                <div className="actions">
                  <button className="button" type="submit" disabled={savingReservation}>
                    {savingReservation ? "Saving…" : "Save reservation"}
                  </button>
                </div>
              </form>
            </section>
          )}
        </>
      )}
    </Layout>
  );
}
