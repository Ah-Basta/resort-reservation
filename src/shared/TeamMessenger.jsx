import { useEffect, useRef, useState } from "react";
import { apiGet, apiPost } from "../auth/api";
import { Notice } from "./UI";

function initials(name) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join("")
    .toUpperCase();
}

function roleLabel(role) {
  return role === "system_admin"
    ? "System administrator"
    : role.charAt(0).toUpperCase() + role.slice(1);
}

function formatMessageTime(value) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value.replace(" ", "T")));
}

function messageError(problem) {
  if (
    problem.status === 503 &&
    problem.message.toLowerCase().includes("database schema is incomplete")
  ) {
    return "Messaging needs its database migration. Run: sudo mysql --protocol=socket < database/team-messages-migration.sql, then reload.";
  }
  return problem.message;
}

export default function TeamMessenger() {
  const [isOpen, setIsOpen] = useState(false);
  const [members, setMembers] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [loadingMembers, setLoadingMembers] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const unreadCount = members.reduce(
    (total, member) => total + Number(member.unread_count || 0),
    0
  );
  const dockRef = useRef(null);
  const endOfMessagesRef = useRef(null);
  const selectedMember = members.find((member) => String(member.id) === String(selectedId));

  useEffect(() => {
    if (!isOpen) return undefined;

    function closeOnOutsidePointer(event) {
      if (dockRef.current && !dockRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    }

    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [isOpen]);

  useEffect(() => {
    let active = true;
    let schemaUnavailable = false;
    let intervalId;

    async function refreshMembers() {
      if (schemaUnavailable) return;
      try {
        const response = await apiGet("team/members");
        if (!active) return;
        setMembers(response.members);
        setSelectedId((current) => current || response.members[0]?.id || null);
        setError("");
      } catch (problem) {
        if (active) setError(messageError(problem));
        if (problem.status === 503) schemaUnavailable = true;
      } finally {
        if (active) setLoadingMembers(false);
      }
    }

    refreshMembers();
    intervalId = window.setInterval(refreshMembers, 15000);
    window.addEventListener("team-messages-updated", refreshMembers);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener("team-messages-updated", refreshMembers);
    };
  }, []);

  useEffect(() => {
    if (!selectedId || !isOpen) return undefined;

    let active = true;
    let firstLoad = true;
    setLoadingMessages(true);

    async function refreshMessages() {
      try {
        const response = await apiGet(`team/messages?peer_id=${encodeURIComponent(selectedId)}`);
        if (!active) return;
        setMessages(response.messages);
        setError("");
        if (firstLoad) {
          firstLoad = false;
          window.dispatchEvent(new Event("team-messages-updated"));
        }
      } catch (problem) {
        if (active) setError(messageError(problem));
      } finally {
        if (active) setLoadingMessages(false);
      }
    }

    refreshMessages();
    const intervalId = window.setInterval(refreshMessages, 5000);
    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [isOpen, selectedId]);

  useEffect(() => {
    endOfMessagesRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages]);

  async function sendMessage(event) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || !selectedId || sending) return;

    setSending(true);
    setError("");
    try {
      const response = await apiPost("team/messages", {
        recipient_id: Number(selectedId),
        body,
      });
      setMessages((current) => [...current, response.message]);
      setDraft("");
      window.dispatchEvent(new Event("team-messages-updated"));
    } catch (problem) {
      setError(messageError(problem));
    } finally {
      setSending(false);
    }
  }

  function handleMessageKeyDown(event) {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229
    ) {
      return;
    }

    event.preventDefault();
    if (draft.trim() && !sending && selectedId) {
      event.currentTarget.form?.requestSubmit();
    }
  }

  function selectMember(memberId) {
    if (String(memberId) === String(selectedId)) return;
    setDraft("");
    setError("");
    setSelectedId(memberId);
  }

  return (
    <div className="team-messenger-dock" ref={dockRef}>
      {isOpen && (
        <section className="team-messenger-window" aria-label="Team messages">
          <header className="team-messenger-window-header">
            <h2>Messages</h2>
            <button
              className="team-messenger-close"
              type="button"
              aria-label="Close messages"
              onClick={() => setIsOpen(false)}
            >
              ×
            </button>
          </header>
          {error && <Notice error>{error}</Notice>}
          <div className="team-messenger-layout">
            <aside className="team-contact-panel" aria-label="Team contacts">
              <h2>Team</h2>
              {loadingMembers ? (
                <p className="team-messenger-empty">Loading team…</p>
              ) : members.length === 0 ? (
                <p className="team-messenger-empty">No other active team accounts.</p>
              ) : (
                <div className="team-contact-list">
                  {members.map((member) => {
                    const unreadCount = Number(member.unread_count || 0);
                    return (
                      <button
                        className={`team-contact${String(member.id) === String(selectedId) ? " selected" : ""}`}
                        type="button"
                        key={member.id}
                        aria-pressed={String(member.id) === String(selectedId)}
                        onClick={() => selectMember(member.id)}
                      >
                        <span className="team-avatar" aria-hidden="true">{initials(member.full_name)}</span>
                        <span className="team-contact-copy">
                          <span className="team-contact-name">
                            <strong>{member.full_name}</strong>
                            {unreadCount > 0 && <span className="team-unread-dot" aria-hidden="true" />}
                          </span>
                          <small>{roleLabel(member.role)}</small>
                        </span>
                        {unreadCount > 0 && (
                          <span className="team-unread-count" aria-label={`${unreadCount} unread messages`}>
                            {unreadCount > 99 ? "99+" : unreadCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </aside>

            <div className="team-conversation">
              {selectedMember ? (
                <>
                  <header className="team-conversation-header">
                    <span className="team-avatar" aria-hidden="true">{initials(selectedMember.full_name)}</span>
                    <span>
                      <strong>{selectedMember.full_name}</strong>
                      <small>{roleLabel(selectedMember.role)}</small>
                    </span>
                  </header>
                  <div className="team-message-list" aria-live="polite" aria-label="Conversation">
                    {loadingMessages && messages.length === 0 ? (
                      <p className="team-messenger-empty">Loading messages…</p>
                    ) : messages.length === 0 ? (
                      <p className="team-messenger-empty">Start a conversation with {selectedMember.full_name}.</p>
                    ) : messages.map((message) => (
                      <article
                        className={`team-message${message.is_mine ? " own" : ""}`}
                        key={message.id}
                      >
                        <p>{message.body}</p>
                        <time dateTime={message.created_at.replace(" ", "T")}>
                          {formatMessageTime(message.created_at)}
                        </time>
                      </article>
                    ))}
                    <div ref={endOfMessagesRef} />
                  </div>
                  <form className="team-message-composer" onSubmit={sendMessage}>
                    <textarea
                      aria-label="Message"
                      rows="2"
                      maxLength="2000"
                      placeholder={`Message ${selectedMember.full_name}`}
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      onKeyDown={handleMessageKeyDown}
                    />
                    <button className="button" type="submit" disabled={!draft.trim() || sending}>
                      {sending ? "Sending…" : "Send"}
                    </button>
                  </form>
                </>
              ) : (
                <p className="team-messenger-empty">Select a team member to start messaging.</p>
              )}
            </div>
          </div>
        </section>
      )}
      <button
        className="team-messenger-launcher"
        type="button"
        aria-label="Toggle messages"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
      >
        <span className="team-messenger-bubble-icon" aria-hidden="true" />
        <span>Messages</span>
        {unreadCount > 0 && (
          <>
            {!isOpen && <span className="message-alert-dot" aria-hidden="true" />}
            <span className="message-alert-badge" aria-label={`${unreadCount} unread messages`}>
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          </>
        )}
      </button>
    </div>
  );
}
