import type { MessagingController, SafetyNumberReport } from './controller';
import type { ChatMessage, Conversation, MessagingState } from './types';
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

/**
 * Mounts a complete chat UI (conversation list, thread, composer, offline banner, receipts, typing, groups) into
 * `container`. Plain DOM with no framework: every OASIS UI kit wraps this, and all user text is set via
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
  const list = el(doc, 'ul', 'oasis-chat__list');
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Conversations');
  const emptyConversations = el(doc, 'p', 'oasis-chat__empty', 'No conversations yet.');
  side.append(banner, list, emptyConversations);

  if (options.allowNewConversations !== false) {
    const form = el(doc, 'form', 'oasis-chat__new');
    const idInput = el(doc, 'input');
    const label = options.recipientPlaceholder ?? 'Avatar id to chat with';
    idInput.placeholder = label;
    idInput.setAttribute('aria-label', label);
    const go = el(doc, 'button', undefined, 'Chat');
    go.type = 'submit';
    const findingRecipient = el(doc, 'div', 'oasis-chat__banner');
    findingRecipient.setAttribute('role', 'status');
    findingRecipient.hidden = true;
    const lookupProgress = el(doc, 'progress');
    lookupProgress.setAttribute('aria-label', 'Finding avatar');
    findingRecipient.append(lookupProgress, doc.createTextNode(' Finding avatar…'));
    form.append(idInput, go);
    const problem = el(doc, 'div', 'oasis-chat__banner');
    problem.setAttribute('role', 'alert');
    problem.hidden = true;
    go.disabled = true;
    idInput.addEventListener('input', () => {
      problem.hidden = true;
      problem.textContent = '';
      go.disabled = idInput.disabled || !idInput.value.trim();
    });
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      const typed = idInput.value.trim();
      if (!typed || go.disabled) return;
      problem.hidden = true;
      go.disabled = true;
      idInput.disabled = true;
      findingRecipient.hidden = false;
      try {
        const id = options.resolveRecipient ? await options.resolveRecipient(typed) : typed;
        idInput.value = '';
        select(`direct:${id}`);
      } catch (error) {
        problem.textContent = (error as Error).message || 'That avatar could not be found.';
        problem.hidden = false;
      } finally {
        go.disabled = !idInput.value.trim();
        idInput.disabled = false;
        findingRecipient.hidden = true;
      }
    });
    side.append(problem, form, findingRecipient);
  }

  const main = el(doc, 'div', 'oasis-chat__main');
  const header = el(doc, 'div', 'oasis-chat__item');
  const back = el(doc, 'button', 'oasis-chat__back oasis-chat__link', '←');
  back.type = 'button';
  back.setAttribute('aria-label', 'Back to conversations');
  back.addEventListener('click', () => {
    switchThread(null);
    root.setAttribute('data-view', 'list');
    render();
  });
  const title = el(doc, 'div', 'oasis-chat__name');
  const verify = el(doc, 'button', 'oasis-chat__link oasis-chat__verify', 'Verify');
  verify.type = 'button';
  verify.setAttribute('aria-label', 'Compare safety numbers');
  verify.hidden = true;
  header.append(back, title, verify);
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
  const sending = el(doc, 'div', 'oasis-chat__banner');
  sending.setAttribute('role', 'status');
  sending.hidden = true;
  const sendProgress = el(doc, 'progress');
  sendProgress.setAttribute('aria-label', 'Sending message');
  sending.append(sendProgress, doc.createTextNode(' Sending message…'));
  composer.append(input, send);
  main.append(header, safety, thread, typing, sending, composer);
  root.append(side, main);
  container.appendChild(root);

  function convoOf(id: string): Conversation | undefined { return state.conversations.find(c => c.id === id); }
  function convoTitle(id: string): string {
    const c = convoOf(id);
    if (c?.isGroup) return c.title || 'Group';
    const other = c?.otherAvatarId ?? (id.startsWith('direct:') ? id.slice(7) : id);
    return name(other);
  }

  const drafts = new Map<string, string>();
  function switchThread(id: string | null) {
    if (selected === id) return;
    if (selected && input.value.trim()) drafts.set(selected, input.value);
    input.value = id ? drafts.get(id) ?? '' : '';
    if (id) drafts.delete(id);
    selected = id;
  }

  function select(id: string) {
    if (safetyOpenFor) { safetyOpenFor = null; safety.hidden = true; safety.textContent = ''; }
    switchThread(id);
    root.setAttribute('data-view', 'thread');
    void controller.markConversationRead(id);
    render();
    input.focus();
  }

  input.addEventListener('input', () => {
    send.disabled = !selected || !sending.hidden || !input.value.trim();
    if (!selected || !input.value.trim()) return;
    const c = convoOf(selected);
    if (c?.isGroup) controller.sendTyping({ conversationId: selected });
    else controller.sendTyping({ toAvatarId: c?.otherAvatarId ?? selected.replace(/^direct:/, '') });
  });

  composer.addEventListener('submit', ev => {
    ev.preventDefault();
    const text = input.value.trim();
    if (!text || !selected || send.disabled) return;
    input.value = '';
    send.disabled = true;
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

  function render() {
    banner.hidden = state.connection === 'online' && state.pendingCount === 0 && !state.authRequired;
    banner.textContent = state.authRequired
      ? `Your session expired — sign in again to send your ${state.pendingCount || ''} waiting message(s). Nothing is lost.`
      : state.connection === 'online'
      ? `${state.pendingCount} message(s) sending…`
      : state.connection === 'connecting' ? 'Connecting…'
      : `Offline — messages are saved and will send when you reconnect${state.pendingCount ? ` (${state.pendingCount} waiting)` : ''}.`;

    list.textContent = '';
    list.hidden = state.conversations.length === 0;
    emptyConversations.hidden = !list.hidden || !!selected;
    for (const c of state.conversations) {
      const li = el(doc, 'li', 'oasis-chat__item');
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(c.id === selected));
      li.tabIndex = 0;
      const text = el(doc, 'div');
      text.style.minWidth = '0';
      text.append(el(doc, 'div', 'oasis-chat__name', convoTitle(c.id)), el(doc, 'div', 'oasis-chat__preview', c.lastMessage?.content ?? ''));
      li.appendChild(text);
      if (c.unreadCount > 0) li.appendChild(el(doc, 'span', 'oasis-chat__badge', String(c.unreadCount)));
      li.addEventListener('click', () => select(c.id));
      li.addEventListener('keydown', e => { if ((e as KeyboardEvent).key === 'Enter') select(c.id); });
      list.appendChild(li);
    }

    const has = !!selected;
    header.hidden = !has; thread.hidden = !has || safetyOpenFor !== null; composer.hidden = !has; typing.hidden = !has;
    const sendingInThread = has && state.connection === 'online' && !state.authRequired &&
      (state.messages[selected as string] ?? []).some(message => message.isOwn && message.state === 'sending');
    sending.hidden = !sendingInThread;
    send.disabled = !has || sendingInThread || !input.value.trim();
    if (!has) { safety.hidden = true; return; }
    verify.hidden = !safetyEnabled || !otherOf(selected as string);
    title.textContent = convoTitle(selected as string);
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

  return {
    select,
    refresh: render,
    showSafetyNumbers: (avatarId: string) => openSafety(avatarId),
    destroy() { unsubscribe(); drafts.clear(); input.value = ''; root.remove(); }
  };
}
