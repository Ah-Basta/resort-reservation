import { useEffect, useState } from "react";
import { apiGet, apiPost, getSession } from "../auth/api";
import {
  addDays,
  formatDate,
  localToday,
  nights,
} from "../shared/Store";

import {
  Badge,
  Field,
  Layout,
  Modal,
  Notice,
  PageHeading,
} from "../shared/UI";

const defaultSearch = {
  arrival: addDays(localToday(), 7),
  departure: addDays(localToday(), 9),
  guests: "2",
  category: "all",
};

function oneMonthAfter(dateValue) {
  const [year, month, day] = dateValue.split("-").map(Number);
  const nextMonth = new Date(year, month, 1);
  const lastDayOfNextMonth = new Date(
    nextMonth.getFullYear(),
    nextMonth.getMonth() + 1,
    0
  ).getDate();
  nextMonth.setDate(Math.min(day, lastDayOfNextMonth));

  return [
    nextMonth.getFullYear(),
    String(nextMonth.getMonth() + 1).padStart(2, "0"),
    String(nextMonth.getDate()).padStart(2, "0"),
  ].join("-");
}

const formatMoney = (amount) =>
  new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    maximumFractionDigits: 2,
  }).format(amount);

function bookingDefaults(room, dates) {
  return {
    ...dates,
    departure: room.type === "Spot" ? dates.arrival : dates.departure,
    arrival_time: room.type === "Spot" ? "09:00" : "15:00",
    departure_time: room.type === "Spot" ? "17:00" : "11:00",
  };
}

function accommodationPhotos(room) {
  return room.images?.length
    ? room.images
    : room.image
      ? [room.image]
      : [];
}

function StayCard({ room, available, nextOpening, onDetails, onBook, onNextOpening }) {
  const images = accommodationPhotos(room);
  const [imageIndex, setImageIndex] = useState(0);
  const [hoveringImage, setHoveringImage] = useState(false);

  useEffect(() => {
    if (!hoveringImage || images.length < 2) return undefined;
    const timer = window.setInterval(() => {
      setImageIndex((current) => (current + 1) % images.length);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [hoveringImage, images.length]);

  function openCard(event) {
    if (event.target.closest("button, a, input, select")) return;
    onDetails(room);
  }

  return (
    <article
      className="stay-card"
      aria-label={`View details for ${room.name}`}
      tabIndex={0}
      onClick={openCard}
      onKeyDown={(event) => {
        if (
          event.target === event.currentTarget &&
          (event.key === "Enter" || event.key === " ")
        ) {
          event.preventDefault();
          onDetails(room);
        }
      }}
    >
      <div
        className="stay-image-wrap"
        onMouseEnter={() => setHoveringImage(true)}
        onMouseLeave={() => setHoveringImage(false)}
      >
        {images.length > 0 ? (
          <button
            className="stay-image-trigger"
            type="button"
            aria-label={`View details for ${room.name}`}
            onClick={() => onDetails(room)}
          >
            <img
              className="stay-image"
              src={images[imageIndex % images.length]}
              alt={`${room.name} accommodation, photo ${imageIndex + 1}`}
              loading="lazy"
            />
          </button>
        ) : (
          <button
            className="stay-image-trigger stay-image-placeholder"
            type="button"
            aria-label={`View details for ${room.name}`}
            onClick={() => onDetails(room)}
          >
            Image coming soon
          </button>
        )}
        <span className="stay-category">{room.category}</span>
      </div>

      <div className="stay-copy">
        <div className="stay-title">
          <h3>
            <button
              className="stay-name-button"
              type="button"
              onClick={() => onDetails(room)}
            >
              {room.name}
            </button>
          </h3>
          <Badge>{available ? "Available" : "Not available"}</Badge>
        </div>
        <p>{room.description}</p>
        <button
          className="stay-details-button"
          type="button"
          onClick={() => onDetails(room)}
        >
          View details and photos
        </button>
        <div className="stay-meta">
          <span>Up to {room.capacity} guests</span>
          <span>
            {formatMoney(room.rate)} {room.type === "Spot" ? "/ day" : "/ night"}
          </span>
        </div>
        {available ? (
          <button className="button" type="button" onClick={() => onBook(room)}>
            Book now
          </button>
        ) : (
          <button
            className="button"
            type="button"
            onClick={() => onNextOpening(room, nextOpening)}
          >
            View next opening
          </button>
        )}
      </div>
    </article>
  );
}

export default function Guest({ mobile = false }) {
  const [rooms, setRooms] = useState([]);
  const [search, setSearch] = useState(defaultSearch);
  const [appliedSearch, setAppliedSearch] =
    useState(defaultSearch);
  const [error, setError] = useState("");
  const [guest, setGuest] = useState(null);
  const [accountUser, setAccountUser] = useState(null);
  const [inventoryLoading, setInventoryLoading] = useState(true);
  const [selectedRoom, setSelectedRoom] = useState(null);
  const [selectedAccommodation, setSelectedAccommodation] = useState(null);
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [reservationPaneOpen, setReservationPaneOpen] = useState(false);
  const [primaryPane, setPrimaryPane] = useState("preview");
  const [bookingDates, setBookingDates] = useState({
    ...defaultSearch,
    arrival_time: "15:00",
    departure_time: "11:00",
  });
  const [addonQuantities, setAddonQuantities] = useState({});
  const [bookingComplete, setBookingComplete] = useState(null);
  const [bookingConfirmationOpen, setBookingConfirmationOpen] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [paymentStage, setPaymentStage] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentNotice, setPaymentNotice] = useState("");
  const [referenceCopied, setReferenceCopied] = useState(false);

  async function signOut() {
    try {
      await apiPost("auth/logout");
      setGuest(null);
      setAccountUser(null);
    } catch (problem) {
      setError(problem.message);
    }
  }

  async function loadAvailability(filters) {
    const params = new URLSearchParams({
      arrival: filters.arrival,
      departure: filters.departure,
      guests: filters.guests,
    });
    const response = await apiGet(`guest/accommodations?${params}`);
    setRooms(response.accommodations);
  }

  useEffect(() => {
    let active = true;
    const pendingRoomId = window.sessionStorage.getItem(
      "resort-pending-room"
    );
    const pendingArrival = window.sessionStorage.getItem(
      "resort-pending-arrival"
    );
    const pendingDeparture = window.sessionStorage.getItem(
      "resort-pending-departure"
    );
    const pendingGuests = window.sessionStorage.getItem(
      "resort-pending-guests"
    );

    Promise.all([
      getSession(),
      apiGet(
        `guest/accommodations?${new URLSearchParams({
          arrival: defaultSearch.arrival,
          departure: defaultSearch.departure,
          guests: defaultSearch.guests,
        })}`
      ),
    ])
      .then(([{ user }, { accommodations }]) => {
        if (!active) return;
        setRooms(accommodations);
        setInventoryLoading(false);
        setAccountUser(user || null);
        if (user?.role === "guest") {
          setGuest(user);
          const room = accommodations.find(
            (item) => String(item.id) === pendingRoomId
          );
          if (room) {
            setSelectedRoom(room);
            setReservationPaneOpen(true);
            setPrimaryPane("reservation");
            const pendingSearch = {
              ...defaultSearch,
              arrival: pendingArrival || defaultSearch.arrival,
              departure: pendingDeparture || defaultSearch.departure,
              guests: pendingGuests || defaultSearch.guests,
            };
            setSearch(pendingSearch);
            setAppliedSearch(pendingSearch);
            setBookingDates(bookingDefaults(room, pendingSearch));
            setTermsAccepted(false);
            window.sessionStorage.removeItem("resort-pending-room");
            window.sessionStorage.removeItem("resort-pending-arrival");
            window.sessionStorage.removeItem("resort-pending-departure");
            window.sessionStorage.removeItem("resort-pending-guests");
          }
        }
      })
      .catch((problem) => {
        if (active) {
          setError(problem.message);
          setInventoryLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const results = rooms
    .filter(
      (room) =>
        appliedSearch.category === "all" ||
        room.category === appliedSearch.category
    )
    .filter((room) => room.capacity >= Number(appliedSearch.guests))
    .map((room) => ({
      room,
      available: room.available,
      nextOpening: room.next_opening,
    }))
    .filter(({ available, nextOpening }) => available || Boolean(nextOpening));

  function updateSearch(event) {
    setSearch((current) => ({
      ...current,
      [event.target.name]: event.target.value,
    }));
  }

  async function checkAvailability(event) {
    event.preventDefault();
    setError("");

    if (search.departure > oneMonthAfter(search.arrival)) {
      setError("A stay may last up to one month.");
      return;
    }

    if (
      search.category !== "Lounge room" &&
      search.departure <= search.arrival
    ) {
      setError("Check-out must be later than check-in.");
      return;
    }

    setInventoryLoading(true);
    try {
      await loadAvailability(search);
      setAppliedSearch({ ...search });
    } catch (problem) {
      setError(problem.message);
    } finally {
      setInventoryLoading(false);
    }
  }

  async function viewNextOpening(room, arrival) {
    const stayLength =
      room.type === "Spot"
        ? 0
        : nights(
            appliedSearch.arrival,
            appliedSearch.departure
          );
    const nextSearch = {
      ...appliedSearch,
      arrival,
      departure:
        room.type === "Spot"
          ? arrival
          : addDays(arrival, stayLength),
    };

    setSearch(nextSearch);
    setInventoryLoading(true);
    setError("");
    try {
      await loadAvailability(nextSearch);
      setAppliedSearch(nextSearch);
    } catch (problem) {
      setError(problem.message);
    } finally {
      setInventoryLoading(false);
    }
  }

  function beginBooking(room, keepPreview = false) {
    setError("");
    setBookingComplete(null);
    setBookingConfirmationOpen(false);
    setTermsAccepted(false);
    if (!guest) {
      window.sessionStorage.setItem("resort-pending-room", room.id);
      window.sessionStorage.setItem(
        "resort-pending-arrival",
        appliedSearch.arrival
      );
      window.sessionStorage.setItem(
        "resort-pending-departure",
        appliedSearch.departure
      );
      window.sessionStorage.setItem(
        "resort-pending-guests",
        appliedSearch.guests
      );
      window.location.hash = "#/sign-in";
      return;
    }

    setSelectedRoom(room);
    setReservationPaneOpen(true);
    setPrimaryPane(keepPreview ? "preview" : "reservation");
    setAddonQuantities({});
    if (!keepPreview) setSelectedAccommodation(null);
    setBookingDates(bookingDefaults(room, appliedSearch));
  }

  function openAccommodation(room) {
    setSelectedRoom(null);
    setReservationPaneOpen(false);
    setBookingConfirmationOpen(false);
    setPrimaryPane("preview");
    setSelectedAccommodation(room);
    setSelectedImageIndex(0);
  }

  function openPreviewForBooking() {
    if (!selectedRoom) return;
    setSelectedAccommodation(selectedRoom);
    setSelectedImageIndex(0);
    setPrimaryPane("reservation");
  }

  function closeSecondaryPane() {
    if (primaryPane === "reservation" && selectedAccommodation) {
      setSelectedAccommodation(null);
      setSelectedImageIndex(0);
      return;
    }
    setSelectedRoom(null);
    setReservationPaneOpen(false);
    setBookingConfirmationOpen(false);
  }

  function closeReservationDialog() {
    setSelectedRoom(null);
    setSelectedAccommodation(null);
    setReservationPaneOpen(false);
    setBookingConfirmationOpen(false);
    setPrimaryPane("preview");
  }

  function closeBookingComplete() {
    setBookingComplete(null);
    setPaymentStage("");
    setPaymentMethod("");
    setPaymentReference("");
    setPaymentNotice("");
    setReferenceCopied(false);
  }

  async function copyReference() {
    if (!bookingComplete) return;
    try {
      await navigator.clipboard.writeText(bookingComplete.reference_code);
      setReferenceCopied(true);
      setPaymentNotice("Reference ID copied to clipboard.");
    } catch {
      setReferenceCopied(false);
      setPaymentNotice("Clipboard access is unavailable. Select the reference ID and copy it manually.");
    }
  }

  async function proceedToPayment() {
    if (!bookingComplete) return;
    await copyReference();
    setPaymentStage("methods");
  }

  async function submitPaymentAttempt(event) {
    event.preventDefault();
    if (paymentReference.trim() !== bookingComplete?.reference_code) {
      setPaymentNotice("Enter the exact reservation reference ID to continue.");
      return;
    }
    setPaymentNotice("");
    setPaymentStage("processing");
    await new Promise((resolve) => window.setTimeout(
      resolve,
      3000 + Math.floor(Math.random() * 2001)
    ));
    try {
      const response = await apiPost(
        `guest/reservations/${encodeURIComponent(bookingComplete.reference_code)}/pay`,
        {
          reference_code: paymentReference.trim(),
          method: paymentMethod,
        }
      );
      setBookingComplete((current) => ({
        ...current,
        status: response.reservation_status,
        paid_amount: response.amount,
        payment_method: response.method,
      }));
      setPaymentStage("success");
      window.dispatchEvent(new Event("reservation-status-updated"));
    } catch (problem) {
      setPaymentNotice(problem.message);
      setPaymentStage("details");
    }
  }

  function reviewBooking(event) {
    event.preventDefault();
    setError("");
    if (bookingDates.departure > oneMonthAfter(bookingDates.arrival)) {
      setError("A stay may last up to one month.");
      return;
    }
    if (!termsAccepted) {
      setError("Please review and accept the Terms & Services to continue.");
      return;
    }

    const arrivalAt = `${bookingDates.arrival}T${bookingDates.arrival_time}`;
    const departureAt = `${selectedRoom.type === "Spot" ? bookingDates.arrival : bookingDates.departure}T${bookingDates.departure_time}`;
    if (departureAt <= arrivalAt) {
      setError("Departure time must be later than arrival time.");
      return;
    }

    setBookingConfirmationOpen(true);
  }

  async function confirmBooking() {
    if (!selectedRoom) return;
    setError("");
    setInventoryLoading(true);
    try {
      const response = await apiPost("guest/reservations", {
        accommodation_id: selectedRoom.id,
        arrival: bookingDates.arrival,
        departure: selectedRoom.type === "Spot"
          ? bookingDates.arrival
          : bookingDates.departure,
        arrival_time: bookingDates.arrival_time,
        departure_time: bookingDates.departure_time,
        guests: bookingDates.guests,
        add_ons: (selectedRoom.add_ons || [])
          .filter((addon) => Number(addonQuantities[addon.id]) > 0)
          .map((addon) => ({
            id: addon.id,
            quantity: Number(addonQuantities[addon.id]),
          })),
        terms_accepted: true,
      });
      setBookingComplete(response.reservation);
      window.dispatchEvent(new Event("reservation-status-updated"));
      setPaymentStage("reference");
      setPaymentMethod("");
      setPaymentReference("");
      setPaymentNotice("");
      setReferenceCopied(false);
      setSelectedRoom(null);
      setSelectedAccommodation(null);
      setSelectedImageIndex(0);
      setReservationPaneOpen(false);
      setBookingConfirmationOpen(false);
      setPrimaryPane("preview");
      await loadAvailability(appliedSearch);
    } catch (problem) {
      setError(problem.message);
    } finally {
      setInventoryLoading(false);
    }
  }

  const selectedAccommodationImages = selectedAccommodation
    ? accommodationPhotos(selectedAccommodation)
    : [];
  const bookingUnits = selectedRoom
    ? selectedRoom.type === "Spot"
      ? 1
      : Math.max(1, nights(bookingDates.arrival, bookingDates.departure))
    : 0;
  const addonSubtotal = selectedRoom
    ? (selectedRoom.add_ons || []).reduce(
      (total, addon) => total + Number(addon.price) * Number(addonQuantities[addon.id] || 0),
      0
    )
    : 0;
  const estimatedTotal = selectedRoom
    ? Number(selectedRoom.rate) * bookingUnits + addonSubtotal
    : 0;

  return (
    <Layout
      mobile={mobile}
      accountName={accountUser?.full_name}
      accountRole={accountUser?.role}
      onSignOut={signOut}
      onAccountSettings={() => {
        window.location.hash = "#/guest-settings";
      }}
    >
      {error && <Notice error>{error}</Notice>}
      <PageHeading
        title="Find your stay"
      />
      <form
        className="panel search-grid"
        onSubmit={checkAvailability}
      >
        <Field label="Check-in / arrival">
          {(id) => (
            <input
              id={id}
              type="date"
              name="arrival"
              min={localToday()}
              value={search.arrival}
              onChange={updateSearch}
              required
            />
          )}
        </Field>

        <Field label="Check-out / departure">
          {(id) => (
            <input
              id={id}
              type="date"
              name="departure"
              min={addDays(search.arrival, 1)}
              max={oneMonthAfter(search.arrival)}
              value={search.departure}
              onChange={updateSearch}
              disabled={search.category === "Lounge room"}
              required={search.category !== "Lounge room"}
            />
          )}
        </Field>

        <Field label="Guests">
          {(id) => (
            <select
              id={id}
              name="guests"
              value={search.guests}
              onChange={updateSearch}
            >
              {[1, 2, 3, 4, 5, 6].map((number) => (
                <option key={number} value={number}>
                  {number} adult{number > 1 ? "s" : ""}
                </option>
              ))}
            </select>
          )}
        </Field>

        <Field label="Accommodation">
          {(id) => (
            <select
              id={id}
              name="category"
              value={search.category}
              onChange={updateSearch}
            >
              <option value="all">All types</option>
              <option value="Bedroom">Bedroom</option>
              <option value="Lounge room">Lounge room</option>
              <option value="Cottage">Cottage</option>
            </select>
          )}
        </Field>

        <button className="button" type="submit">
          Find stays
        </button>
      </form>

      <div className="results-heading">
        <h2>
          {results.length} stay{results.length === 1 ? "" : "s"} to
          explore
        </h2>
        <p>
          {formatDate(appliedSearch.arrival)}
          {appliedSearch.category !== "Lounge room" && (
            <> – {formatDate(appliedSearch.departure)}</>
          )}
          {" · "}
          {appliedSearch.guests} adults
        </p>
      </div>

      <section className="room-grid" aria-label="Accommodation options">
        {inventoryLoading && rooms.length === 0 ? (
          <p>Loading accommodations…</p>
        ) : results.map(({ room, available, nextOpening }) => (
          <StayCard
            key={room.id}
            room={room}
            available={available}
            nextOpening={nextOpening}
            onDetails={openAccommodation}
            onBook={beginBooking}
            onNextOpening={viewNextOpening}
          />
        ))}

        {!inventoryLoading && results.length === 0 && (
          <p className="empty">
            No stays match those filters. Try other dates, a different
            type, or fewer guests.
          </p>
        )}
      </section>

      {error && <Notice error>{error}</Notice>}

      {bookingComplete && (
        <Modal
          title={paymentStage === "reference"
            ? "Reservation request received"
            : paymentStage === "methods"
              ? "Choose a payment method"
              : paymentStage === "details"
                ? `${paymentMethod} payment details`
                : paymentStage === "processing"
                  ? "Processing payment"
                  : "Payment successful"}
          className="payment-flow-dialog"
          onClose={closeBookingComplete}
        >
          <section className="payment-receipt" aria-label="Reservation receipt">
            <header className="payment-receipt-heading">
              <span>Accommodation</span>
              <h3>{bookingComplete.accommodation_name}</h3>
            </header>
            <div className="payment-receipt-dates">
              <div>
                <span>Arrival</span>
                <strong>{formatDate(bookingComplete.starts_at.slice(0, 10))}</strong>
                <small>{bookingComplete.starts_at.slice(11, 16)}</small>
              </div>
              <div>
                <span>Departure</span>
                <strong>{formatDate(bookingComplete.ends_at.slice(0, 10))}</strong>
                <small>{bookingComplete.ends_at.slice(11, 16)}</small>
              </div>
            </div>
            {bookingComplete.add_ons?.length > 0 && (
              <div className="payment-receipt-addons">
                <span>Add-ons</span>
                {bookingComplete.add_ons.map((addon) => (
                  <div key={`${addon.name}-${addon.quantity}`}>
                    <span>{addon.name} × {addon.quantity}</span>
                    <strong>{formatMoney(Number(addon.line_total))}</strong>
                  </div>
                ))}
              </div>
            )}
            <div className="payment-receipt-total">
              <span>Total</span>
              <strong>{formatMoney(Number(bookingComplete.total_price))}</strong>
            </div>
            <div className="payment-reference-box">
              <div>
                <span>Reference ID</span>
                <code>{bookingComplete.reference_code}</code>
              </div>
              <button
                className="button secondary small"
                type="button"
                onClick={copyReference}
                aria-label="Copy reservation reference ID"
              >
                {referenceCopied ? "Copied" : "Copy"}
              </button>
            </div>
          </section>
          {paymentNotice && <Notice>{paymentNotice}</Notice>}
          {paymentStage === "reference" ? (
            <>
              <p className="booking-estimate-note">
                Reservation status: pending until payment is completed.
              </p>
              <div className="actions">
                <button className="button" type="button" onClick={proceedToPayment}>
                  Proceed with payment
                </button>
              </div>
            </>
          ) : paymentStage === "methods" ? (
            <>
              <p className="booking-estimate-note">
                Select a method to continue with your reservation payment.
              </p>
              <div className="payment-method-options">
                {["GCash", "Maya", "Bank transfer"].map((method) => (
                  <button
                    className="payment-method-option"
                    type="button"
                    key={method}
                    onClick={() => {
                      setPaymentMethod(method);
                      setPaymentReference("");
                      setPaymentStage("details");
                    }}
                  >
                    <strong>{method}</strong>
                    <small>Payment method</small>
                  </button>
                ))}
              </div>
              <button className="button secondary" type="button" onClick={() => setPaymentStage("reference")}>
                Back to reference
              </button>
            </>
          ) : paymentStage === "details" ? (
            <form className="stack" onSubmit={submitPaymentAttempt}>
              <p className="booking-estimate-note">
                Confirm the reservation reference to complete payment with {paymentMethod}.
              </p>
              <Field label="Paste reservation reference ID">
                {(id) => (
                  <input
                    id={id}
                    autoComplete="off"
                    required
                    value={paymentReference}
                    onChange={(event) => setPaymentReference(event.target.value)}
                  />
                )}
              </Field>
              <div className="actions">
                <button className="button secondary" type="button" onClick={() => setPaymentStage("methods")}>
                  Back
                </button>
                <button className="button" type="submit">
                  Proceed
                </button>
              </div>
            </form>
          ) : paymentStage === "processing" ? (
            <div className="payment-processing" role="status" aria-live="polite">
              <span className="payment-spinner" aria-hidden="true" />
              <strong>Processing payment…</strong>
              <p>Please keep this window open.</p>
            </div>
          ) : (
            <div className="payment-success" role="status" aria-live="polite">
              <span className="payment-success-mark" aria-hidden="true" />
              <h3>Payment successful</h3>
              <p>{formatMoney(Number(bookingComplete.paid_amount))} recorded via {bookingComplete.payment_method}. Reservation {bookingComplete.reference_code} is confirmed.</p>
              <button className="button" type="button" onClick={closeBookingComplete}>
                Done
              </button>
            </div>
          )}
        </Modal>
      )}

      {(selectedAccommodation || (reservationPaneOpen && selectedRoom && guest)) && (
        <Modal
          title={selectedAccommodation?.name || `Reserve ${selectedRoom?.name || "stay"}`}
          className={`reservation-dialog${selectedAccommodation && reservationPaneOpen && selectedRoom ? " is-split" : ""}${reservationPaneOpen && !selectedAccommodation ? " is-booking-only" : ""}`}
          onClose={closeReservationDialog}
        >
          <div
            className={`reservation-modal-layout${selectedAccommodation ? " has-preview" : ""}${reservationPaneOpen && selectedRoom && guest ? " has-reservation" : ""}`}
          >
            {selectedAccommodation && (
              <section className="reservation-pane accommodation-preview-pane">
                {reservationPaneOpen && primaryPane === "reservation" && (
                  <button
                    className="button secondary small pane-back-button preview-back-button"
                    type="button"
                    aria-label="Back to reservation details"
                    onClick={closeSecondaryPane}
                  >
                    Back to reservation
                  </button>
                )}
                <div className="accommodation-detail">
                  <div className="accommodation-detail-overview">
                    {selectedAccommodationImages.length > 0 ? (
                      <div className="accommodation-gallery">
                        {selectedAccommodationImages.length > 1 && (
                          <button
                            className="gallery-nav previous"
                            type="button"
                            aria-label="Previous photo"
                            onClick={() =>
                              setSelectedImageIndex((current) =>
                                (current - 1 + selectedAccommodationImages.length) % selectedAccommodationImages.length
                              )
                            }
                          >
                            <span aria-hidden="true">‹</span>
                          </button>
                        )}
                        <img
                          className="accommodation-detail-image"
                          src={selectedAccommodationImages[selectedImageIndex % selectedAccommodationImages.length]}
                          alt={`${selectedAccommodation.name} photo ${selectedImageIndex + 1}`}
                        />
                        {selectedAccommodationImages.length > 1 && (
                          <>
                            <button
                              className="gallery-nav next"
                              type="button"
                              aria-label="Next photo"
                              onClick={() =>
                                setSelectedImageIndex((current) =>
                                  (current + 1) % selectedAccommodationImages.length
                                )
                              }
                            >
                              <span aria-hidden="true">›</span>
                            </button>
                            <span className="gallery-count">
                              {(selectedImageIndex % selectedAccommodationImages.length) + 1} / {selectedAccommodationImages.length}
                            </span>
                          </>
                        )}
                      </div>
                    ) : (
                      <div className="accommodation-gallery accommodation-detail-placeholder">
                        Image coming soon
                      </div>
                    )}
                    <div className="accommodation-detail-facts">
                      <div>
                        <span>Category</span>
                        <strong>{selectedAccommodation.category}</strong>
                      </div>
                      <div>
                        <span>Capacity</span>
                        <strong>Up to {selectedAccommodation.capacity} guests</strong>
                      </div>
                      <div>
                        <span>Rate</span>
                        <strong>
                          {formatMoney(selectedAccommodation.rate)} {selectedAccommodation.type === "Spot" ? "/ day" : "/ night"}
                        </strong>
                      </div>
                    </div>
                  </div>
                  <p className="accommodation-description">{selectedAccommodation.description}</p>
                </div>
                {!reservationPaneOpen && (
                  <div className="reservation-pane-actions">
                    <button
                      className="button"
                      type="button"
                      onClick={() => beginBooking(selectedAccommodation, true)}
                    >
                      Book now
                    </button>
                  </div>
                )}
              </section>
            )}

            {reservationPaneOpen && selectedRoom && guest && (
              <section className="reservation-pane booking-pane">
                <div className="booking-pane-heading">
                  {selectedAccommodation && primaryPane === "preview" ? (
                    <button
                      className="button secondary small pane-back-button"
                      type="button"
                      aria-label="Back to stay preview"
                      onClick={closeSecondaryPane}
                    >
                      Back
                    </button>
                  ) : !selectedAccommodation ? (
                    <button
                      className="button secondary small"
                      type="button"
                      onClick={openPreviewForBooking}
                    >
                      View stay
                    </button>
                  ) : null}
                  <h3>Reservation details</h3>
                </div>
                <p className="booking-description">
                  {selectedRoom.description} Up to {selectedRoom.capacity} guests.
                  {" "}Your request is subject to resort confirmation; payment is not collected online.
                </p>
                {error && <Notice error>{error}</Notice>}
                {bookingConfirmationOpen ? (
                  <section className="booking-confirmation" aria-label="Confirm reservation">
                    <h4>Review your reservation</h4>
                    <dl className="booking-confirmation-details">
                      <div>
                        <dt>Arrival</dt>
                        <dd>{formatDate(bookingDates.arrival)} at {bookingDates.arrival_time}</dd>
                      </div>
                      <div>
                        <dt>Departure</dt>
                        <dd>
                          {formatDate(selectedRoom.type === "Spot" ? bookingDates.arrival : bookingDates.departure)} at {bookingDates.departure_time}
                        </dd>
                      </div>
                      <div>
                        <dt>Guests</dt>
                        <dd>{bookingDates.guests}</dd>
                      </div>
                      {(selectedRoom.add_ons || [])
                        .filter((addon) => Number(addonQuantities[addon.id]) > 0)
                        .map((addon) => (
                          <div key={addon.id}>
                            <dt>{addon.name}</dt>
                            <dd>
                              {addonQuantities[addon.id]} x {formatMoney(Number(addon.price))}
                            </dd>
                          </div>
                        ))}
                      <div className="booking-confirmation-total">
                        <dt>Estimated total</dt>
                        <dd>{formatMoney(estimatedTotal)}</dd>
                      </div>
                    </dl>
                    <p className="booking-estimate-note">
                      Confirming sends your request to the resort. Payment is not collected online.
                    </p>
                    <div className="booking-confirmation-actions">
                      <button
                        className="button secondary"
                        type="button"
                        onClick={() => setBookingConfirmationOpen(false)}
                        disabled={inventoryLoading}
                      >
                        Back to details
                      </button>
                      <button
                        className="button"
                        type="button"
                        onClick={confirmBooking}
                        disabled={inventoryLoading}
                      >
                        {inventoryLoading ? "Sending…" : "Confirm reservation"}
                      </button>
                    </div>
                  </section>
                ) : (
                <form className="stack reservation-form" onSubmit={reviewBooking}>
                  <div className="reservation-dates-grid">
                    <Field label={selectedRoom.type === "Spot" ? "Visit date" : "Check-in / arrival"}>
                      {(id) => (
                        <input
                          id={id}
                          type="date"
                          min={localToday()}
                          value={bookingDates.arrival}
                          required
                          onChange={(event) =>
                            setBookingDates((current) => ({
                              ...current,
                              arrival: event.target.value,
                              ...(selectedRoom.type === "Spot"
                                ? { departure: event.target.value }
                                : {}),
                            }))
                          }
                        />
                      )}
                    </Field>
                    <Field label={selectedRoom.type === "Spot" ? "Departure date (same day)" : "Check-out / departure"}>
                      {(id) => (
                        <input
                          id={id}
                          type="date"
                          min={addDays(bookingDates.arrival, selectedRoom.type === "Spot" ? 0 : 1)}
                          max={oneMonthAfter(bookingDates.arrival)}
                          value={selectedRoom.type === "Spot" ? bookingDates.arrival : bookingDates.departure}
                          required={selectedRoom.type !== "Spot"}
                          disabled={selectedRoom.type === "Spot"}
                          onChange={(event) =>
                            setBookingDates((current) => ({
                              ...current,
                              departure: event.target.value,
                            }))
                          }
                        />
                      )}
                    </Field>
                  </div>
                  {selectedRoom.type === "Spot" && (
                    <p className="booking-estimate-note">
                      Spots are day-use bookings. The departure date matches the visit date; choose the departure time below.
                    </p>
                  )}
                  <div className="reservation-schedule-grid">
                    <Field label="Arrival time">
                      {(id) => (
                        <input
                          id={id}
                          type="time"
                          value={bookingDates.arrival_time}
                          required
                          onChange={(event) =>
                            setBookingDates((current) => ({
                              ...current,
                              arrival_time: event.target.value,
                            }))
                          }
                        />
                      )}
                    </Field>
                    <Field label={selectedRoom.type === "Spot" ? "Departure time" : "Check-out time"}>
                      {(id) => (
                        <input
                          id={id}
                          type="time"
                          value={bookingDates.departure_time}
                          required
                          onChange={(event) =>
                            setBookingDates((current) => ({
                              ...current,
                              departure_time: event.target.value,
                            }))
                          }
                        />
                      )}
                    </Field>
                    <Field label="Guests">
                      {(id) => (
                        <select
                          id={id}
                          value={bookingDates.guests}
                          onChange={(event) =>
                            setBookingDates((current) => ({
                              ...current,
                              guests: event.target.value,
                            }))
                          }
                        >
                          {Array.from(
                            { length: selectedRoom.capacity },
                            (_, index) => index + 1
                          ).map((count) => (
                            <option key={count} value={count}>
                              {count} guest{count === 1 ? "" : "s"}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                  </div>
                  <p className="booking-guest-summary">
                    Guest: {guest.full_name} ({guest.email})
                  </p>
                  {(selectedRoom.add_ons || []).length > 0 && (
                    <fieldset className="booking-addon-options">
                      <legend>Optional add-ons</legend>
                      {selectedRoom.add_ons.map((addon) => (
                        <div className="booking-addon-row" key={addon.id}>
                          <div className="booking-addon-copy">
                            <strong>{addon.name}</strong>
                            {addon.description && <span>{addon.description}</span>}
                            <small>{formatMoney(Number(addon.price))} per item</small>
                          </div>
                          <Field label="Qty">
                            {(id) => (
                              <input
                                id={id}
                                type="number"
                                min="0"
                                max="20"
                                step="1"
                                value={addonQuantities[addon.id] ?? 0}
                                aria-label={`${addon.name} quantity`}
                                onChange={(event) =>
                                  setAddonQuantities((current) => ({
                                    ...current,
                                    [addon.id]: Number(event.target.value),
                                  }))
                                }
                              />
                            )}
                          </Field>
                        </div>
                      ))}
                    </fieldset>
                  )}
                  <div className="booking-estimate">
                    <span>
                      Estimated total
                      {addonSubtotal > 0 && (
                        <small>{formatMoney(addonSubtotal)} add-ons included</small>
                      )}
                    </span>
                    <strong>{formatMoney(estimatedTotal)}</strong>
                  </div>
                  <p className="booking-estimate-note">
                    Final total is calculated by the resort system. Payment is not collected online.
                  </p>
                  <label className="checkbox-label booking-terms">
                    <input
                      type="checkbox"
                      required
                      checked={termsAccepted}
                      onChange={(event) => setTermsAccepted(event.target.checked)}
                    />
                    <span>
                      I agree to the{" "}
                      <a href="#/terms" target="_blank" rel="noreferrer">
                        Terms & Services
                      </a>
                      .
                    </span>
                  </label>
                  <button className="button" type="submit" disabled={inventoryLoading}>
                    Review reservation
                  </button>
                </form>
                )}
              </section>
            )}
          </div>
        </Modal>
      )}

    </Layout>
  );
}
