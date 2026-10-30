let csrfToken = "";

export class ApiError extends Error {
  constructor(message, status, retryAfter = 0, extraCheckRequired = false) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
    this.extraCheckRequired = extraCheckRequired;
  }
}

async function readResponse(response) {
  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new ApiError(
      payload.error || "The server could not complete that request.",
      response.status,
      Number(payload.retry_after) || 0,
      payload.extra_check_required === true
    );
  }

  if (payload.csrf_token) csrfToken = payload.csrf_token;
  return payload;
}

export async function getSession() {
  return readResponse(
    await fetch("/api/auth/session", {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    })
  );
}

export async function apiPost(path, data = {}) {
  if (!csrfToken) {
    await getSession();
  }

  const response = await readResponse(
    await fetch(`/api/${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(data),
    })
  );

  if (path === "auth/logout") csrfToken = "";
  return response;
}

export async function apiPostForm(path, formData) {
  if (!csrfToken) {
    await getSession();
  }

  return readResponse(
    await fetch(`/api/${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: formData,
    })
  );
}

export async function apiGet(path) {
  return readResponse(
    await fetch(`/api/${path}`, {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    })
  );
}
