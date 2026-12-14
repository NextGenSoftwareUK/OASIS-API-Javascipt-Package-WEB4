import type { MessagingController, SafetyNumberReport } from './controller';
import type { ChatMessage, Conversation, GroupInvitation, MessagingState } from './types';
import { MESSAGING_CSS } from './styles';

export interface MessagingViewOptions {
  theme?: 'light' | 'dark' | 'oasis';
  /** Display name for an avatar id. Defaults to a shortened id. */
  resolveName?: (avatarId: string) => string;
  /** Pre-select a conversation (conversation id, e.g. `direct:<avatarId>` or a group id). */
  initialConversationId?: string;
  /** Show the "new chat / new group" controls. */
  allowNewConversations?: boolean;
  placeholder?: string;
  /**
   * Turns what a person typed in the "new chat" box (username, email, ...) into an avatar id. Throw with a readable
   * message when nobody matches. Without it the box takes an avatar id.
   */
  resolveRecipient?: (input: string) => Promise<string> | string;
  recipientPlaceholder?: string;
  /**
   * Show the "Verify" control in direct chats so two people can compare device-key safety numbers. Defaults to on
   * whenever the controller encrypts content.
   */
  showSafetyNumbers?: boolean;
}

export interface MessagingView {
  destroy(): void;
  select(conversationId: string): void;
  /** Re-renders, e.g. after the host has learnt more display names. */
  refresh(): void;
  /** Opens the safety-number comparison for a direct chat partner. */
  showSafetyNumbers(avatarId: string): Promise<void>;
}

const STYLE_ID = 'oasis-messaging-styles';

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export function tick(m: ChatMessage): string {
  if (!m.isOwn) return '';
  switch (m.state) {
    case 'sending': return '🕓';
    case 'queued': return '🕓 queued';
    case 'sent': return '✓';
    case 'delivered': return '✓✓';
    case 'read': return '✓✓ read';
    case 'failed': return '⚠ failed';
    default: return '';
  }
}

/** "Waiting for 2 to accept" for a group you created with open invitations; '' when there are none. */
export function waitingToAccept(c: Conversation | undefined): string {
  const n = c?.isGroup ? (c.pendingParticipantIds ?? []).length : 0;
  return n ? `Waiting for ${n} to accept` : '';
}

/**
 * Mounts a complete chat UI (conversation list, group invitations, thread, composer, offline banner, receipts,
 * typing, groups) into `container`. Plain DOM with no framework: every OASIS UI kit wraps this, and all user text is set via
 * textContent, never innerHTML.
 */
export function createMessagingView(container: HTMLElement, controller: MessagingController, options: MessagingViewOptions = {}): MessagingView {
  const doc = container.ownerDocument as Document;
  if (!doc.getElementById(STYLE_ID)) {
    const style = el(doc, 'style');
    style.id = STYLE_ID;
    style.textContent = MESSAGING_CSS;
    (doc.head || doc.documentElement).appendChild(style);
  }
  const name = options.resolveName ?? ((id: string) => id.slice(0, 8));
  let selected: string | null = options.initialConversationId ?? null;
  let state: MessagingState = controller.getState();

  const root = el(doc, 'div', 'oasis-chat');
  root.setAttribute('data-theme', options.theme ?? 'light');
  root.setAttribute('data-view', selected ? 'thread' : 'list');
  const side = el(doc, 'div', 'oasis-chat__side');
  const banner = el(doc, 'div', 'oasis-chat__banner');
  banner.setAttribute('role', 'status');
  const invites = el(doc, 'div', 'oasis-chat__invites');
  invites.setAttribute('role', 'region');
  invites.setAttribute('aria-label', 'Group invitations');
  const list = el(doc, 'ul', 'oasis-chat__list');
  list.setAttribute('role', 'listbox');
  side.append(banner, invites, list);
  /** Invitations with an accept or decline in flight, and the last answer that failed. */
  const answering = new Set<string>();
  let inviteProblem = '';

  if (options.allowNewConversations !== false) {
    const form = el(doc, 'form', 'oasis-chat__new');
    const idInput = el(doc, 'input');
    const label = options.recipientPlaceholder ?? 'Avatar id to chat with';
    idInput.placeholder = label;
    idInput.setAttribute('aria-label', label);
    const go = el(doc, 'button', undefined, 'Chat');
    go.type = 'submit';
    form.append(idInput, go);
    const problem = el(doc, 'div', 'oasis-chat__banner');
    problem.setAttribute('role', 'alert');
    problem.hidden = true;
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      const typed = idInput.value.trim();
      if (!typed || go.disabled) return;
      problem.hidden = true;
      go.disabled = true;
      try {
        const id = options.resolveRecipient ? await options.resolveRecipient(typed) : typed;
        idInput.value = '';
        select(`direct:${id}`);
      } catch (error) {
        problem.textContent = (error as Error).message || 'That avatar could not be found.';
        problem.hidden = false;
      } finally {
        go.disabled = false;
      }
    });
    side.append(problem, form);
  }

  const main = el(doc, 'div', 'oasis-chat__main');
  const header = el(doc, 'div', 'oasis-chat__item');
  const back = el(doc, 'button', 'oasis-chat__back oasis-chat__link', '←');
  back.type = 'button';
  back.setAttribute('aria-label', 'Back to conversations');
  back.addEventListener('click', () => {
    selected = null;
    root.setAttribute('data-view', 'list');
    render();
    // Opening the list is when a person looks for new invitations; the server has no push event for them.
    void controller.refreshInvitations();
  });
  const title = el(doc, 'div', 'oasis-chat__name');
  const verify = el(doc, 'button', 'oasis-chat__link oasis-chat__verify', 'Verify');
  verify.type = 'button';
  verify.setAttribute('aria-label', 'Compare safety numbers');
  verify.hidden = true;
  header.append(back, title, verify);
  const pendingNote = el(doc, 'div', 'oasis-chat__pending');
  pendingNote.setAttribute('role', 'status');
  pendingNote.hidden = true;
  const safety = el(doc, 'div', 'oasis-chat__safety');
  safety.setAttribute('role', 'dialog');
  safety.setAttribute('aria-label', 'Safety numbers');
  safety.hidden = true;
  const safetyEnabled = (options.showSafetyNumbers ?? true) && controller.encryptionEnabled;
  let safetyOpenFor: string | null = null;
  const thread = el(doc, 'div', 'oasis-chat__thread');
  thread.setAttribute('role', 'log');
  thread.setAttribute('aria-live', 'polite');
  const typing = el(doc, 'div', 'oasis-chat__typing');
  const composer = el(doc, 'form', 'oasis-chat__composer');
  const input = el(doc, 'input');
  input.placeholder = options.placeholder ?? 'Type a message…';
  input.setAttribute('aria-label', 'Message');
  input.autocomplete = 'off';
  const send = el(doc, 'button', undefined, 'Send');
  send.type = 'submit';
  composer.append(input, send);
  main.append(header, pendingNote, safety, thread, typing, composer);
  root.append(side, main);
  container.appendChild(root);

  function convoOf(id: string): Conversation | undefined { return state.conversations.find(c => c.id === id); }
  function convoTitle(id: string): string {
    const c = convoOf(id);
    if (c?.isGroup) return c.title || 'Group';
    const other = c?.otherAvatarId ?? (id.startsWith('direct:') ? id.slice(7) : id);
    return name(other);
  }

  function select(id: string) {
    if (safetyOpenFor) { safetyOpenFor = null; safety.hidden = true; safety.textContent = ''; }
    selected = id;
    root.setAttribute('data-view', 'thread');
    void controller.markConversationRead(id);
    render();
    input.focus();
  }

  input.addEventListener('input', () => {
    if (!selected) return;
    const c = convoOf(selected);
    if (c?.isGroup) controller.sendTyping({ conversationId: selected });
    else controller.sendTyping({ toAvatarId: c?.otherAvatarId ?? selected.replace(/^direct:/, '') });
  });

  composer.addEventListener('submit', ev => {
    ev.preventDefault();
    const text = input.value.trim();
    if (!text || !selected) return;
    input.value = '';
    const c = convoOf(selected);
    if (c?.isGroup || (!selected.startsWith('direct:'))) void controller.sendToGroup(selected, text);
    else void controller.sendDirect(selected.slice(7), text);
  });

  function otherOf(id: string): string | null {
    const c = convoOf(id);
    if (c?.isGroup || (!c && !id.startsWith('direct:'))) return null;
    return c?.otherAvatarId ?? id.slice(7);
  }

  /** Splits 60 digits into lines of four groups so people can read them aloud. */
  function digitLines(n: string): string[] {
    const groups = n.split(' ');
    const lines: string[] = [];
    for (let i = 0; i < groups.length; i += 4) lines.push(groups.slice(i, i + 4).join(' '));
    return lines;
  }

  async function openSafety(other: string) {
    safetyOpenFor = other;
    safety.hidden = false;
    thread.hidden = true;
    safety.textContent = '';
    safety.appendChild(el(doc, 'div', 'oasis-chat__preview', 'Loading safety numbers…'));
    try {
      const report = await controller.getSafetyNumbers(other);
      if (safetyOpenFor !== other) return;
      showSafety(report);
    } catch (error) {
      if (safetyOpenFor !== other) return;
      safety.textContent = '';
      const problem = el(doc, 'div', 'oasis-chat__banner', (error as Error).message || 'The device keys could not be loaded.');
      problem.setAttribute('role', 'alert');
      safety.append(problem, closeButton());
    }
  }

  function closeButton() {
    const close = el(doc, 'button', 'oasis-chat__link', 'Close');
    close.type = 'button';
    close.addEventListener('click', closeSafety);
    return close;
  }

  function closeSafety() {
    safetyOpenFor = null;
    safety.hidden = true;
    safety.textContent = '';
    render();
  }

  function showSafety(report: SafetyNumberReport) {
    safety.textContent = '';
    safety.appendChild(el(doc, 'div', 'oasis-chat__name', `Safety numbers with ${name(report.avatarId)}`));
    safety.appendChild(el(doc, 'p', 'oasis-chat__preview',
      'Compare these numbers in person or on a call. If they match on both screens, nobody has swapped a key.'));
    if (!report.devices.length) {
      safety.appendChild(el(doc, 'p', undefined, `${name(report.avatarId)} has no device keys yet, so messages to them are not encrypted.`));
    }
    for (const d of report.devices) {
      const card = el(doc, 'div', 'oasis-chat__safety-device');
      card.setAttribute('data-verified', String(d.verified));
      card.setAttribute('data-changed', String(d.changed));
      card.appendChild(el(doc, 'div', 'oasis-chat__preview', `Device ${d.deviceId.slice(0, 8)}`));
      const digits = el(doc, 'div', 'oasis-chat__digits');
      for (const line of digitLines(d.safetyNumber)) digits.appendChild(el(doc, 'div', undefined, line));
      card.appendChild(digits);
      card.appendChild(el(doc, 'div', 'oasis-chat__safety-status',
        d.verified ? '✓ Verified' : d.changed ? '⚠ This key changed since you verified. Compare again.' : 'Not verified'));
      safety.appendChild(card);
    }
    safety.appendChild(el(doc, 'p', 'oasis-chat__preview', `Your device fingerprint: ${report.myFingerprint}`));
    const actions = el(doc, 'div', 'oasis-chat__safety-actions');
    if (report.devices.length && report.devices.some(d => !d.verified)) {
      const mark = el(doc, 'button', undefined, 'Numbers match: mark as verified');
      mark.type = 'button';
      mark.addEventListener('click', async () => {
        mark.disabled = true;
        await controller.markSafetyNumbersVerified(report);
        if (safetyOpenFor === report.avatarId) await openSafety(report.avatarId);
      });
      actions.appendChild(mark);
    }
    actions.appendChild(closeButton());
    safety.appendChild(actions);
  }

  verify.addEventListener('click', () => {
    const other = selected ? otherOf(selected) : null;
    if (other) void openSafety(other);
  });

  async function answer(invitation: GroupInvitation, accept: boolean) {
    const id = invitation.conversationId;
    if (answering.has(id)) return;
    answering.add(id);
    inviteProblem = '';
    render();
    try {
      if (accept) {
        const joined = await controller.acceptInvitation(id);
        answering.delete(id);
        select(joined.id);
      } else {
        await controller.declineInvitation(id);
      }
    } catch (error) {
      inviteProblem = (error as Error).message || 'The invitation could not be answered.';
    } finally {
      answering.delete(id);
      render();
    }
  }

  function renderInvitations() {
    invites.textContent = '';
    invites.hidden = !state.invitations.length && !inviteProblem;
    if (state.invitations.length) invites.appendChild(el(doc, 'div', 'oasis-chat__invites-title', 'Invitations'));
    for (const inv of state.invitations) {
      const row = el(doc, 'div', 'oasis-chat__invite');
      row.setAttribute('data-conversation-id', inv.conversationId);
      const text = el(doc, 'div');
      text.style.minWidth = '0';
      const groupName = inv.title || 'Group';
      text.append(el(doc, 'div', 'oasis-chat__name', groupName), el(doc, 'div', 'oasis-chat__preview', `Invited by ${name(inv.invitedByAvatarId)}`));
      const actions = el(doc, 'div', 'oasis-chat__invite-actions');
      const accept = el(doc, 'button', 'oasis-chat__accept', 'Accept');
      accept.type = 'button';
      accept.setAttribute('aria-label', `Accept the invitation to ${groupName}`);
      const decline = el(doc, 'button', 'oasis-chat__link oasis-chat__decline', 'Decline');
      decline.type = 'button';
      decline.setAttribute('aria-label', `Decline the invitation to ${groupName}`);
      accept.disabled = decline.disabled = answering.has(inv.conversationId);
      accept.addEventListener('click', () => void answer(inv, true));
      decline.addEventListener('click', () => void answer(inv, false));
      actions.append(accept, decline);
      row.append(text, actions);
      invites.appendChild(row);
    }
    if (inviteProblem) {
      const problem = el(doc, 'div', 'oasis-chat__banner', inviteProblem);
      problem.setAttribute('role', 'alert');
      invites.appendChild(problem);
    }
  }

  function render() {
    banner.hidden = state.connection === 'online' && state.pendingCount === 0 && !state.authRequired;
    banner.textContent = state.authRequired
      ? `Your session expired — sign in again to send your ${state.pendingCount || ''} waiting message(s). Nothing is lost.`
      : state.connection === 'online'
      ? `${state.pendingCount} message(s) sending…`
      : state.connection === 'connecting' ? 'Connecting…'
      : `Offline — messages are saved and will send when you reconnect${state.pendingCount ? ` (${state.pendingCount} waiting)` : ''}.`;

    renderInvitations();
    list.textContent = '';
    if (!state.conversations.length && !selected) list.appendChild(el(doc, 'li', 'oasis-chat__empty', 'No conversations yet.'));
    for (const c of state.conversations) {
      const li = el(doc, 'li', 'oasis-chat__item');
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(c.id === selected));
      li.tabIndex = 0;
      const text = el(doc, 'div');
      text.style.minWidth = '0';
      text.append(el(doc, 'div', 'oasis-chat__name', convoTitle(c.id)), el(doc, 'div', 'oasis-chat__preview', c.lastMessage?.content ?? waitingToAccept(c)));
      li.appendChild(text);
      if (c.unreadCount > 0) li.appendChild(el(doc, 'span', 'oasis-chat__badge', String(c.unreadCount)));
      li.addEventListener('click', () => select(c.id));
      li.addEventListener('keydown', e => { if ((e as KeyboardEvent).key === 'Enter') select(c.id); });
      list.appendChild(li);
    }

    const has = !!selected;
    header.hidden = !has; thread.hidden = !has || safetyOpenFor !== null; composer.hidden = !has; typing.hidden = !has;
    if (!has) { safety.hidden = true; pendingNote.hidden = true; return; }
    verify.hidden = !safetyEnabled || !otherOf(selected as string);
    title.textContent = convoTitle(selected as string);
    const open = convoOf(selected as string);
    const waiting = waitingToAccept(open);
    pendingNote.hidden = !waiting;
    pendingNote.textContent = waiting
      ? `${waiting}: ${(open?.pendingParticipantIds ?? []).map(name).join(', ')}. Invited people join the group when they accept.`
      : '';
    const msgs = state.messages[selected as string] ?? [];
    const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 60;
    thread.textContent = '';
    if (!msgs.length) thread.appendChild(el(doc, 'div', 'oasis-chat__empty', 'Say hello 👋'));
    for (const m of msgs) {
      const bubble = el(doc, 'div', 'oasis-chat__msg');
      bubble.setAttribute('data-own', String(m.isOwn));
      bubble.setAttribute('data-state', m.state);
      if (!m.isOwn && convoOf(selected as string)?.isGroup) bubble.appendChild(el(doc, 'div', 'oasis-chat__preview', name(m.fromAvatarId)));
      bubble.appendChild(el(doc, 'div', undefined, m.content));
      const meta = el(doc, 'div', 'oasis-chat__meta');
      meta.appendChild(el(doc, 'span', undefined, new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })));
      const t = tick(m);
      if (t) meta.appendChild(el(doc, 'span', undefined, t));
      if (m.state === 'failed') {
        const retry = el(doc, 'button', 'oasis-chat__link', 'Retry');
        retry.type = 'button';
        retry.addEventListener('click', () => void controller.retry(m.id));
        meta.appendChild(retry);
      }
      bubble.appendChild(meta);
      thread.appendChild(bubble);
    }
    if (atBottom) thread.scrollTop = thread.scrollHeight;
    const who = (state.typing[selected as string] ?? []).map(name);
    typing.textContent = who.length ? `${who.join(', ')} ${who.length > 1 ? 'are' : 'is'} typing…` : '';
  }

  const unsubscribe = controller.subscribe(s => {
    state = s;
    render();
    // New incoming messages in the open conversation are read immediately.
    if (selected && (s.messages[selected] ?? []).some(m => !m.isOwn && m.state !== 'read')) void controller.markConversationRead(selected);
  });
  // Mounting on a running controller (a reopened panel or tab) shows the list: check for invitations. A controller
  // that has not started yet reads them in start().
  if (state.connection !== 'offline') void controller.refreshInvitations();

  return {
    select,
    refresh: render,
    showSafetyNumbers: (avatarId: string) => openSafety(avatarId),
    destroy() { unsubscribe(); root.remove(); }
  };
}
