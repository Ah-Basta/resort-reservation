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
  Modal,
  ReservationTable,
  useConfirmation,
} from "../shared/UI";
import ReservationPayments from "../shared/ReservationPayments";

const formatMoney = (amount) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    maximumFractionDigits: 2,
  }).format(Number(amount) || 0);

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
    totalPrice: Number(row.total_price),
    discountPercent: Number(row.discount_percent || 0),
    discountAmount: Number(row.discount_amount || 0),
    paidAmount: Number(row.paid_amount || 0),
    refundPending: Number(row.refund_pending || 0),
    refundPaid: Number(row.refund_paid || 0),
    refundPercent: Number(row.refund_percent || 0),
    refundAmount: Number(row.refund_amount || 0),
    refundReason: row.refund_reason,
    add_ons: row.add_ons || [],
    createdAt: row.created_at.slice(0, 10),
    cancelledAt: row.cancelled_at ? row.cancelled_at.slice(0, 10) : null,
  };
}

export default function Manager({
  role = "Manager",
  view = "manage",
  onNavigate,
  backLink = false,
  accountName,
  onSignOut,
  onAccountSettings,
  children,
}) {
  const confirmAction = useConfirmation();
  const [bookings, setBookings] = useState([]);
  const [accommodations, setAccommodations] = useState([]);
  const [categories, setCategories] = useState([]);
  const [addingAccommodation, setAddingAccommodation] = useState(false);
  const [editingAccommodationId, setEditingAccommodationId] = useState(null);
  const [accommodationImages, setAccommodationImages] = useState([]);
  const [accommodationAddons, setAccommodationAddons] = useState([]);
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
  const [reservationReportMode, setReservationReportMode] = useState("daily");
  const [paymentReport, setPaymentReport] = useState(null);
  const [paymentReportLoading, setPaymentReportLoading] = useState(false);
  const [paymentReportError, setPaymentReportError] = useState("");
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

  function closeAccommodationForm() {
    setAddingAccommodation(false);
    setEditingAccommodationId(null);
    setAccommodationImages([]);
    setAccommodationAddons([]);
    setImageInputKey((key) => key + 1);
    setInventoryError("");
  }

  function beginAddAccommodation() {
    setAddingAccommodation(true);
    setEditingAccommodationId(null);
    setAccommodationImages([]);
    setAccommodationAddons([]);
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
  }

  useEffect(() => {
    if (view === "settings") {
      setLoading(false);
      return;
    }

    setLoading(true);
    refreshDashboard()
      .then(() => setError(""))
      .catch((problem) => setError(problem.message))
      .finally(() => setLoading(false));
  }, [view]);

  useEffect(() => {
    if (view !== "reports") return undefined;
    let active = true;
    const params = new URLSearchParams();
    if (reservationReportMode !== "all") {
      let start = reportDate;
      let end = reportDate;
      if (reservationReportMode === "weekly") {
        const selectedDate = new Date(`${reportDate}T00:00:00`);
        start = addDays(reportDate, -((selectedDate.getDay() + 6) % 7));
        end = addDays(start, 6);
      } else if (reservationReportMode === "monthly") {
        const [year, month] = reportDate.slice(0, 7).split("-").map(Number);
        start = `${reportDate.slice(0, 7)}-01`;
        end = `${reportDate.slice(0, 7)}-${String(new Date(year, month, 0).getDate()).padStart(2, "0")}`;
      }
      params.set("start", start);
      params.set("end", end);
    }

    async function refreshPaymentReport() {
      setPaymentReportLoading(true);
      try {
        const response = await apiGet(`manager/payment-report?${params}`);
        if (active) {
          setPaymentReport(response);
          setPaymentReportError("");
        }
      } catch (problem) {
        if (active) setPaymentReportError(problem.message);
      } finally {
        if (active) setPaymentReportLoading(false);
      }
    }

    refreshPaymentReport();
    window.addEventListener("payments-updated", refreshPaymentReport);
    return () => {
      active = false;
      window.removeEventListener("payments-updated", refreshPaymentReport);
    };
  }, [view, reportDate, reservationReportMode]);

  function beginEditAccommodation(accommodation) {
    setAddingAccommodation(true);
    setEditingAccommodationId(accommodation.id);
    setAccommodationImages([]);
    setAccommodationAddons((accommodation.add_ons || []).map((addon, index) => ({
      key: `${addon.id || addon.name}-${index}`,
      name: addon.name,
      description: addon.description || "",
      price: String(addon.price),
    })));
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
      discount_percent: String(booking.discountPercent || 0),
      refund_reason: booking.refundReason || "owner_fault",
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
      window.dispatchEvent(new Event("reservation-status-updated"));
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
    if (!await confirmAction(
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
    formData.set("add_ons", JSON.stringify(accommodationAddons.map(({ name, description, price }) => ({ name, description, price }))));
    accommodationImages.forEach((image) => formData.append("images[]", image));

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
      setAccommodationImages([]);
      setAccommodationAddons([]);
      setImageInputKey((key) => key + 1);
      setEditingAccommodationId(null);
      setAddingAccommodation(false);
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
    if (!await confirmAction(action)) return;

    const formData = new FormData();
    formData.set("name", accommodationForm.name.trim());
    formData.set("description", accommodationForm.description);
    formData.set("type_id", accommodationForm.type_id);
    formData.set("capacity", accommodationForm.capacity);
    formData.set("price", accommodationForm.price);
    formData.set("pricing_unit", accommodationForm.pricing_unit);
    formData.set("is_public", accommodationForm.is_public ? "1" : "0");
    formData.set("confirm", "1");
    formData.set("add_ons", JSON.stringify(accommodationAddons.map(({ name, description, price }) => ({ name, description, price }))));
    accommodationImages.forEach((image) => formData.append("images[]", image));

    try {
      const response = await apiPostForm(
        `manager/accommodations/${editingAccommodationId}/update`,
        formData
      );
      setInventoryNotice(response.message);
      setEditingAccommodationId(null);
      setAccommodationImages([]);
      setAccommodationAddons([]);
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
    if (!await confirmAction(action)) return;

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
    if (!await confirmAction(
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

  const selectedReportDate = new Date(`${reportDate}T00:00:00`);
  const weekStart = addDays(
    reportDate,
    -((selectedReportDate.getDay() + 6) % 7)
  );
  const weekEnd = addDays(weekStart, 7);
  const reportMonth = reportDate.slice(0, 7);
  const reportRows = bookings.filter((booking) => {
    const activityDates = [booking.createdAt, booking.cancelledAt].filter(Boolean);
    const dateMatches = reservationReportMode === "all"
      || (reservationReportMode === "monthly"
        ? booking.arrival.slice(0, 7) === reportMonth
        : activityDates.some((date) =>
          reservationReportMode === "daily"
            ? date === reportDate
            : date >= weekStart && date < weekEnd
        ));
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
      backLink={backLink}
      accountName={accountName}
      onSignOut={onSignOut}
      onAccountSettings={onAccountSettings}
    >
      {children}
      {error && <Notice error>{error}</Notice>}
      {reservationNotice && <Notice>{reservationNotice}</Notice>}
      {reservationError && <Notice error>{reservationError}</Notice>}
      {loading && <p>Loading reservation data…</p>}

      {!loading && !error && (
        <>
          {view === "reports" && <section className="panel management-report-panel">
            <div className="filter-grid reports-filter-grid">
              {reservationReportMode !== "all" && (
                <Field label={
                  reservationReportMode === "weekly"
                    ? "Date in week"
                    : reservationReportMode === "monthly"
                      ? "Date in month"
                      : "Report date"
                }>
                  {(id) => (
                    <input
                      id={id}
                      type={reservationReportMode === "monthly" ? "month" : "date"}
                      required
                      value={reservationReportMode === "monthly" ? reportMonth : reportDate}
                      onChange={(event) => {
                        if (event.target.value) {
                          setReportDate(
                            reservationReportMode === "monthly"
                              ? `${event.target.value}-01`
                              : event.target.value
                          );
                        }
                      }}
                    />
                  )}
                </Field>
              )}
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
                type="button"
                onClick={() =>
                  downloadCSV(
                    reportRows,
                    reservationReportMode === "all"
                      ? "all-reservations.csv"
                      : `reservation-report-${reservationReportMode}-${reportDate}.csv`
                  )
                }
              >
                Export {reservationReportMode} report
              </button>
            </div>
            {reservationReportMode !== "monthly" && (
              <p className="hint">
                {reservationReportMode === "weekly"
                  ? "Weekly view covers Monday through Sunday for the selected date."
                  : "Reports include reservations stored in the resort database."}
              </p>
            )}
          </section>}

          {view === "reports" && (
            <section className="section-gap management-report-panel">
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

          {view === "reports" && (
            <section className="panel section-gap payment-report-panel">
              <div className="reservation-report-summary">
                <h2>Payment and refund activity</h2>
                <button
                  className="button secondary small"
                  type="button"
                  disabled={!paymentReport?.payments?.length}
                  onClick={() => downloadCSV(
                    paymentReport?.payments || [],
                    `payment-activity-${reservationReportMode}-${reportDate}.csv`
                  )}
                >
                  Export report
                </button>
              </div>
              <p className="hint">
                {reservationReportMode === "all"
                  ? "Payment receipts and booking refund adjustments, grouped by their recorded dates."
                  : `Payment receipts and booking refund adjustments recorded during the selected ${reservationReportMode} period.`}
              </p>
              {paymentReportError && <Notice error>{paymentReportError}</Notice>}
              {paymentReportLoading ? (
                <p>Loading payment report…</p>
              ) : paymentReport && (
                <>
                  <div className="metric-grid payment-report-totals">
                    {[
                      [formatMoney(paymentReport.received_total), "Received"],
                      [formatMoney(paymentReport.net_total), "Earnings"],
                      [formatMoney(paymentReport.refunded_total), "Refunded"],
                    ].map(([value, label]) => (
                      <div className="payment-report-metric" key={label}>
                        <strong>{value}</strong>
                        <span>{label}</span>
                      </div>
                    ))}
                  </div>
                  <div className="table-scroll section-gap report-table-scroll">
                    <table>
                      <caption className="sr-only">Payment receipts and booking refund adjustments</caption>
                      <thead>
                        <tr>
                          <th scope="col">Date</th>
                          <th scope="col">Reference</th>
                          <th scope="col">Guest</th>
                          <th scope="col">Room or spot</th>
                          <th scope="col">Type</th>
                          <th scope="col">Method</th>
                          <th scope="col">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {paymentReport.payments.map((payment) => (
                          <tr key={payment.id}>
                            <td>{payment.verified_at?.slice(0, 16) || "—"}</td>
                            <td>{payment.reference_code}</td>
                            <td>{payment.guest_name}</td>
                            <td>{payment.accommodation_name}</td>
                            <td>{payment.payment_type.replaceAll("_", " ")}</td>
                            <td>{payment.method || "—"}</td>
                            <td>{formatMoney(payment.amount)}</td>
                          </tr>
                        ))}
                        {paymentReport.payments.length === 0 && (
                          <tr><td colSpan="7" className="empty">No payment or refund activity in this period.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>
          )}

          {view === "manage" && (
            <section className="panel">
                <div className="section-title">
                  <div>
                    <h2>Room & spot availability</h2>
                  </div>
                  <button
                    className="button small"
                    type="button"
                    onClick={addingAccommodation ? closeAccommodationForm : beginAddAccommodation}
                  >
                    {addingAccommodation ? "Cancel" : "Add room or spot"}
                  </button>
                </div>
                {!addingAccommodation && inventoryError && <Notice error>{inventoryError}</Notice>}
                {!addingAccommodation && inventoryNotice && <Notice>{inventoryNotice}</Notice>}
                {addingAccommodation && (
                  <Modal
                    title={editingAccommodationId ? "Edit accommodation" : "Add room or spot"}
                    className="accommodation-dialog"
                    onClose={closeAccommodationForm}
                    closeOnBackdrop={false}
                  >
                    {inventoryError && <Notice error>{inventoryError}</Notice>}
                    <form
                      className="stack accommodation-form"
                      onSubmit={editingAccommodationId ? saveAccommodation : addAccommodation}
                    >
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
                      <div className="addon-editor">
                        <div className="addon-editor-heading">
                          <div>
                            <h3>Optional add-ons</h3>
                            <p>Set per-item prices guests can choose when booking this area.</p>
                          </div>
                          <button
                            className="button secondary small"
                            type="button"
                            disabled={accommodationAddons.length >= 20}
                            onClick={() =>
                              setAccommodationAddons((current) => [
                                ...current,
                                {
                                  key: `new-${Date.now()}-${current.length}`,
                                  name: "",
                                  description: "",
                                  price: "",
                                },
                              ])
                            }
                          >
                            {accommodationAddons.length >= 20 ? "Limit reached" : "Add item"}
                          </button>
                        </div>
                        {accommodationAddons.map((addon, index) => (
                          <div className="addon-editor-row" key={addon.key}>
                            <Field label="Item name">
                              {(id) => (
                                <input
                                  id={id}
                                  maxLength="120"
                                  placeholder="Extra pillow"
                                  required
                                  value={addon.name}
                                  onChange={(event) =>
                                    setAccommodationAddons((current) =>
                                      current.map((item, itemIndex) =>
                                        itemIndex === index
                                          ? { ...item, name: event.target.value }
                                          : item
                                      )
                                    )
                                  }
                                />
                              )}
                            </Field>
                            <Field label="Description (optional)">
                              {(id) => (
                                <input
                                  id={id}
                                  maxLength="300"
                                  placeholder="Per stay"
                                  value={addon.description}
                                  onChange={(event) =>
                                    setAccommodationAddons((current) =>
                                      current.map((item, itemIndex) =>
                                        itemIndex === index
                                          ? { ...item, description: event.target.value }
                                          : item
                                      )
                                    )
                                  }
                                />
                              )}
                            </Field>
                            <Field label="Price per item">
                              {(id) => (
                                <input
                                  id={id}
                                  type="number"
                                  min="0"
                                  max="99999999.99"
                                  step="0.01"
                                  required
                                  value={addon.price}
                                  onChange={(event) =>
                                    setAccommodationAddons((current) =>
                                      current.map((item, itemIndex) =>
                                        itemIndex === index
                                          ? { ...item, price: event.target.value }
                                          : item
                                      )
                                    )
                                  }
                                />
                              )}
                            </Field>
                            <button
                              className="button secondary small addon-remove"
                              type="button"
                              aria-label={`Remove ${addon.name || "add-on"}`}
                              onClick={() =>
                                setAccommodationAddons((current) =>
                                  current.filter((_, itemIndex) => itemIndex !== index)
                                )
                              }
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>
                      <Field label="Accommodation photos (up to 10 JPEG, PNG, or WebP images; max 5 MB each)">
                        {(id) => (
                          <input
                            key={imageInputKey}
                            id={id}
                            type="file"
                            multiple
                            accept="image/jpeg,image/png,image/webp"
                            onChange={(event) => {
                              const files = Array.from(event.target.files || []);
                              if (files.length > 10 || files.some((file) =>
                                !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
                                file.size > 5 * 1024 * 1024
                              )) {
                                setInventoryError(
                                  "Choose up to 10 JPEG, PNG, or WebP images under 5 MB each."
                                );
                                event.target.value = "";
                                setAccommodationImages([]);
                                return;
                              }
                              setInventoryError("");
                              setAccommodationImages(files);
                            }}
                          />
                        )}
                      </Field>
                      {accommodationImages.length > 0 && (
                        <div className="accommodation-image-preview">
                          <span>{accommodationImages.length} new photo{accommodationImages.length === 1 ? "" : "s"} selected</span>
                          <ul>
                            {accommodationImages.map((image) => (
                              <li key={`${image.name}-${image.lastModified}`}>
                                {image.name}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {editingAccommodationId && (
                        (() => {
                          const existingImages = accommodations.find(
                            (item) => item.id === editingAccommodationId
                          )?.images;
                          const images = existingImages?.length
                            ? existingImages
                            : accommodations.find(
                              (item) => item.id === editingAccommodationId
                            )?.image
                              ? [accommodations.find(
                                (item) => item.id === editingAccommodationId
                              ).image]
                              : [];
                          return (
                            <div className="accommodation-image-preview">
                              <span>Current photos ({images.length})</span>
                              {images.length > 0 ? (
                                <div className="accommodation-image-list">
                                  {images.map((image, index) => (
                                    <img
                                      key={image}
                                      src={image}
                                      alt={`${accommodationForm.name} photo ${index + 1}`}
                                    />
                                  ))}
                                </div>
                              ) : (
                                <span>No photos uploaded</span>
                              )}
                            </div>
                          );
                        })()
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
                        onClick={closeAccommodationForm}
                      >
                        Cancel
                      </button>
                    </div>
                    </form>
                  </Modal>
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
            <div className="reservation-report-heading">
              <div className="report-mode-switch" role="group" aria-label="Reservation report period">
                {[
                  ["daily", "Daily"],
                  ["weekly", "Weekly"],
                  ["monthly", "Monthly"],
                  ["all", "All"],
                ].map(([mode, label]) => (
                  <button
                    className={`report-mode-button${reservationReportMode === mode ? " active" : ""}`}
                    type="button"
                    key={mode}
                    aria-pressed={reservationReportMode === mode}
                    onClick={() => setReservationReportMode(mode)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="reservation-report-summary">
                <h2>{
                  reservationReportMode === "daily"
                    ? "Daily reservation report"
                    : reservationReportMode === "weekly"
                      ? "Weekly reservation report"
                      : reservationReportMode === "monthly"
                        ? "Monthly reservation report"
                        : "All reservations"
                }</h2>
                <span className="hint">
                  {reportRows.length} matching reservations
                </span>
              </div>
            </div>
            <ReservationTable
              className="report-table-scroll"
              bookings={reportRows}
              onSelect={(id) => {
                const booking = bookings.find((item) => item.id === id);
                if (booking) beginEditReservation(booking);
              }}
            />
          </section>}

          {reservationForm && (
            <Modal
              title={`Update reservation ${selectedReservationId}`}
              className="reservation-edit-dialog"
              onClose={() => {
                setSelectedReservationId(null);
                setReservationForm(null);
              }}
            >
              {selectedReservation && (
                <div className="section-gap">
                  <p><strong>Guest:</strong> {selectedReservation.firstName} {selectedReservation.lastName}</p>
                  <p><strong>Email:</strong> {selectedReservation.guestEmail}</p>
                  <p><strong>Phone:</strong> {selectedReservation.guestPhone}</p>
                  <p><strong>Accommodation:</strong> {selectedReservation.roomName}</p>
                  <p><strong>Total:</strong> {formatMoney(selectedReservation.totalPrice)}</p>
                  {selectedReservation.add_ons.length > 0 && (
                    <p>
                      <strong>Add-ons:</strong>{" "}
                      {selectedReservation.add_ons.map((addon) =>
                        `${addon.name} x${addon.quantity} (${formatMoney(addon.line_total)})`
                      ).join(", ")}
                    </p>
                  )}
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
                {reservationForm.status === "confirmed" && (
                  <>
                    <Field label="Discount percentage">
                      {(id) => (
                        <input
                          id={id}
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={reservationForm.discount_percent}
                          onChange={(event) => setReservationForm((form) => ({
                            ...form,
                            discount_percent: event.target.value,
                          }))}
                        />
                      )}
                    </Field>
                    <p className="hint">Any verified amount above the discounted total is simulated as refunded to the guest account.</p>
                  </>
                )}
                {reservationForm.status === "cancelled" && (
                  <>
                    <Field label="Cancellation reason and refund policy">
                      {(id) => (
                        <select
                          id={id}
                          value={reservationForm.refund_reason}
                          onChange={(event) => setReservationForm((form) => ({
                            ...form,
                            refund_reason: event.target.value,
                          }))}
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
              {selectedReservation && (
                <ReservationPayments
                  reservation={{ ...selectedReservation, status: reservationForm.status }}
                  onUpdated={(nextStatus) => {
                    if (nextStatus) {
                      setReservationForm((form) => form && ({ ...form, status: nextStatus }));
                    }
                    refreshDashboard();
                    window.dispatchEvent(new Event("payments-updated"));
                  }}
                />
              )}
            </Modal>
          )}
        </>
      )}
    </Layout>
  );
}
