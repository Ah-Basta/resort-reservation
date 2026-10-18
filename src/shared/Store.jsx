import {
  createContext,
  useContext,
  useEffect,
  useState,
} from "react";

const StoreContext = createContext(null);

const STORAGE_KEY = "resort-reservation-demo-v2";

export const DEMO_GUEST_ID = "guest-maya";

export const rooms = [
  {
    id: "garden-room-a",
    name: "Garden Room A",
    type: "Room",
    category: "Bedroom",
    capacity: 2,
    rate: 2800,
    description: "Queen bed · Private bathroom · Garden view",
    image:
      "https://images.unsplash.com/photo-1611892440504-42a792e24d32?auto=format&fit=crop&w=1200&q=85",
  },
  {
    id: "family-room-b",
    name: "Family Room B",
    type: "Room",
    category: "Bedroom",
    capacity: 4,
    rate: 4200,
    description: "Two double beds · Private bathroom",
    image:
      "https://images.unsplash.com/photo-1590490360182-c33d57733427?auto=format&fit=crop&w=1200&q=85",
  },
  {
    id: "garden-gazebo",
    name: "Garden Lounge",
    type: "Spot",
    category: "Lounge room",
    capacity: 6,
    rate: 1500,
    description: "Covered seating · Outdoor area",
    image:
      "https://images.unsplash.com/photo-1616486338812-3dadae4b4ace?auto=format&fit=crop&w=1200&q=85",
  },
  {
    id: "picnic-spot-a",
    name: "Picnic Spot A",
    type: "Spot",
    category: "Lounge room",
    capacity: 4,
    rate: 900,
    description: "Picnic table · Shaded open-air setting",
    image:
      "https://images.unsplash.com/photo-1497250681960-ef046c08a56e?auto=format&fit=crop&w=1200&q=85",
  },
  {
    id: "palm-cottage",
    name: "Palm Cottage",
    type: "Room",
    category: "Cottage",
    capacity: 4,
    rate: 3800,
    description: "Private cottage · Two double beds · Veranda",
    image:
      "https://images.unsplash.com/photo-1449158743715-0a90ebb6d2d8?auto=format&fit=crop&w=1200&q=85",
  },
];

const initialState = {
  bookings: [],

  availability: {
    "2026-11-07:picnic-spot-a": "Unavailable",
  },
};

export function localToday() {
  const now = new Date();

  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
}

export function formatDate(value) {
  if (!value) return "—";

  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(`${value}T12:00:00`));
}

export function addDays(value, amount) {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);

  return date.toISOString().slice(0, 10);
}

export function nights(arrival, departure) {
  return Math.max(
    0,
    Math.round(
      (
        Date.parse(`${departure}T00:00:00Z`) -
        Date.parse(`${arrival}T00:00:00Z`)
      ) / 86400000
    )
  );
}

export function roomById(id) {
  return rooms.find((room) => room.id === id);
}

function interval(room, arrival, departure) {
  return {
    start: arrival,
    end:
      room.type === "Spot"
        ? addDays(arrival, 1)
        : departure,
  };
}

function readInitialState() {
  try {
    const saved = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY)
    );

    if (
      saved &&
      Array.isArray(saved.bookings) &&
      saved.availability &&
      typeof saved.availability === "object"
    ) {
      return saved;
    }
  } catch {
    // Invalid or unavailable browser store goes back.
  }

  return initialState;
}

export function ResortProvider({ children }) {
  const [state, setState] = useState(readInitialState);
  const [storageError, setStorageError] = useState("");

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(state)
      );

      setStorageError("");
    } catch {
      setStorageError(
        "Browser storage is unavailable. Changes will last only for this session."
      );
    }
  }, [state]);

  function isAvailable(
    roomId,
    arrival,
    departure,
    guestCount,
    ignoreBookingId
  ) {
    const room = roomById(roomId);

    if (
      !room ||
      !arrival ||
      !departure ||
      arrival < localToday() ||
      !Number.isInteger(Number(guestCount)) ||
      Number(guestCount) < 1 ||
      Number(guestCount) > room.capacity
    ) {
      return false;
    }

    if (room.type === "Room" && departure <= arrival) {
      return false;
    }

    const requested = interval(room, arrival, departure);

    for (
      let day = requested.start;
      day < requested.end;
      day = addDays(day, 1)
    ) {
      const manualStatus =
        state.availability[`${day}:${roomId}`];

      if (manualStatus && manualStatus !== "Available") {
        return false;
      }
    }

    return !state.bookings.some((booking) => {
      if (
        booking.id === ignoreBookingId ||
        booking.roomId !== roomId ||
        booking.status === "Cancelled"
      ) {
        return false;
      }

      const existing = interval(
        room,
        booking.arrival,
        booking.departure
      );

      return (
        requested.start < existing.end &&
        existing.start < requested.end
      );
    });
  }

  function saveBooking(input, existingId) {
    const room = roomById(input.roomId);

    if (!room) {
      throw new Error("Please select a valid room or spot.");
    }

    const existing = existingId
      ? state.bookings.find((item) => item.id === existingId)
      : null;

    if (existingId && !existing) {
      throw new Error("This reservation could not be found.");
    }

    if (
      !isAvailable(
        input.roomId,
        input.arrival,
        input.departure,
        input.guests,
        existingId
      )
    ) {
      throw new Error(
        "This room or spot is not available for the selected dates and guest count."
      );
    }

    const nextNumber =
      Math.max(
        1044,
        ...state.bookings.map((booking) => {
          return Number(booking.id.replace("R-", "")) || 0;
        })
      ) + 1;

    const booking = {
      ...input,
      id: existingId || `R-${nextNumber}`,
      guestId: existing?.guestId || input.guestId || DEMO_GUEST_ID,
      guests: Number(input.guests),
      departure:
        room.type === "Spot"
          ? input.arrival
          : input.departure,
      status: existing?.status || "Confirmed",
      createdAt: existing?.createdAt || localToday(),
      paymentStatus: "Demo only — not processed",
    };

    setState((current) => ({
      ...current,
      bookings: existingId
        ? current.bookings.map((item) =>
            item.id === existingId ? booking : item
          )
        : [...current.bookings, booking],
    }));

    return booking;
  }

  function updateStatus(id, status) {
    const booking = state.bookings.find(
      (item) => item.id === id
    );

    if (!booking) {
      throw new Error("Reservation not found.");
    }

    if (
      status !== "Cancelled" &&
      !isAvailable(
        booking.roomId,
        booking.arrival,
        booking.departure,
        booking.guests,
        booking.id
      )
    ) {
      throw new Error(
        "The reservation cannot be activated because its dates are unavailable."
      );
    }

    setState((current) => ({
      ...current,
      bookings: current.bookings.map((item) =>
        item.id === id
          ? {
              ...item,
              status,
              cancelledAt:
                status === "Cancelled"
                  ? localToday()
                  : undefined,
            }
          : item
      ),
    }));
  }

  function saveAvailability(date, updates) {
    setState((current) => {
      const availability = { ...current.availability };

      Object.entries(updates).forEach(([roomId, status]) => {
        availability[`${date}:${roomId}`] = status;
      });

      return { ...current, availability };
    });
  }

  return (
    <StoreContext.Provider
      value={{
        ...state,
        storageError,
        isAvailable,
        saveBooking,
        updateStatus,
        saveAvailability,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
}

export function useResort() {
  const context = useContext(StoreContext);

  if (!context) {
    throw new Error("useResort requires ResortProvider.");
  }

  return context;
}

export function downloadCSV(bookings, filename) {
  const headers = [
    "Reference",
    "Guest",
    "Room or spot",
    "Arrival",
    "Departure",
    "Guests",
    "Status",
    "Created",
  ];

  // Prevent spreadsheet formula execution in exported guest input.
  const cell = (value) => {
    let text = String(value ?? "");

    if (/^[=+\-@\t\r\n]/.test(text)) {
      text = `'${text}`;
    }

    return `"${text.replaceAll('"', '""')}"`;
  };

  const rows = bookings.map((booking) => [
    booking.id,
    `${booking.firstName} ${booking.lastName}`,
    roomById(booking.roomId)?.name || "",
    booking.arrival,
    booking.departure,
    booking.guests,
    booking.status,
    booking.createdAt,
  ]);

  const content = [headers, ...rows]
    .map((row) => row.map(cell).join(","))
    .join("\r\n");

  const blob = new Blob(["\uFEFF", content], {
    type: "text/csv;charset=utf-8",
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();

  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}