import type { ErrorEvent, Exception, ReactNativeOptions, StackFrame } from '@sentry/react-native';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

/**
 * What leaves the app is built here from a short list; everything else on an event is left behind (messages, user,
 * request, breadcrumbs, contexts, tags, extras, attachments, variables). An error's message can repeat what a person
 * typed or what the server said, so none is sent: the error's kind and where it happened are.
 *
 * Used twice: in `beforeSend`, which still has the error itself, and on every envelope at the transport (sdk.ts), the
 * last step before the network, which also meets what the SDK sends without asking `beforeSend`.
 */
const TYPES = new Set([
  'Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'URIError', 'EvalError', 'AggregateError', 'ApiError',
  'AbortError', 'TimeoutError', 'NetworkError', 'SecurityError', 'InvalidStateError', 'QuotaExceededError', 'ChunkLoadError',
]);
const LEVELS = new Set(['fatal', 'error', 'warning', 'info', 'debug']);
/** A name from code: no spaces (but `new X`, `async x`), no @, so no name, address or sentence. */
const FUNCTION = /^(?:(?:new|async) )?[\w$.<>[\]?]{1,100}$/;
const MECHANISM = /^[a-z_.]{1,60}$/i;

/** The names the app's own script has, built or served. */
const BUNDLE = /^(?:[\w.()[\]+-]{1,80}-[0-9a-f]{32}\.js|main\.jsbundle|index\.android\.bundle|index\.bundle|entry\.bundle)$/;

const matching = (value: unknown, pattern: RegExp): string | undefined => (typeof value === 'string' && pattern.test(value) ? value : undefined);

/** The app's version (app.config.ts), to tie a fault to a build. Nothing from an event goes into it. */
export function appRelease(): string | undefined {
  const version = matching(Constants.expoConfig?.version, /^\d{1,4}(\.\d{1,4}){0,3}$/);
  return version && `mediconnect-mobile@${version}`;
}

/** The script's file name only: a path or address can carry a person's id or what they searched for. */
function script(address: unknown): string | undefined {
  const name = typeof address === 'string' ? address.split(/[?#]/)[0].split('/').pop() : undefined;
  return name && BUNDLE.test(name) ? `app:///${name}` : undefined;
}

/**
 * A stack starts with the error's message, and the SDK reads any line shaped like a frame as one. So a frame needs the
 * app's own script name and a position, and one whose position is written in the message is left out.
 */
function frames(list: StackFrame[] | undefined, message: string): StackFrame[] {
  const text = message.replace(/:0+(?=\d)/g, ':');
  return (list ?? []).flatMap((frame) => {
    const filename = script(frame.filename);
    const { lineno, colno, in_app } = frame;
    if (!filename || typeof lineno !== 'number' || typeof colno !== 'number' || text.includes(`:${lineno}:${colno}`)) return [];
    return [{ filename, function: matching(frame.function, FUNCTION), lineno, colno, in_app: typeof in_app === 'boolean' ? in_app : undefined }];
  });
}

function exception({ type, value, mechanism, stacktrace }: Exception, message: string | undefined): Exception {
  return {
    type: type && TYPES.has(type) ? type : 'Error',
    mechanism: mechanism && { type: matching(mechanism.type, MECHANISM) ?? 'generic', handled: typeof mechanism.handled === 'boolean' ? mechanism.handled : undefined },
    stacktrace: { frames: frames(stacktrace?.frames, message ?? (typeof value === 'string' ? value : '')) },
  };
}

/**
 * The engine writes the message at the head of the stack when the error is made. If it is no longer the message the
 * error has, the check in `frames` cannot tell a line of the old one from a frame. A stack without "at" lines has no
 * message in it.
 */
function staleStack(error: unknown, depth = 0): boolean {
  const { message, stack, cause } = (typeof error === 'object' && error !== null ? error : {}) as { message?: unknown; stack?: unknown; cause?: unknown };
  if (depth > 5) return true;
  if (typeof stack === 'string' && /^\s+at /m.test(stack)) {
    const at = typeof message === 'string' && message ? `${stack}\n`.indexOf(`${message}\n`) : -1;
    if (message ? at < 0 || stack.slice(0, at).includes('\n') : !/^[\w$]+(: )?\n/.test(stack)) return true;
  }
  return cause instanceof Error && staleStack(cause, depth + 1);
}

/** The report that leaves, or nothing when the event is not an error. Undefined fields are dropped when serialised. */
export function safeEvent(event: ErrorEvent, message?: string): ErrorEvent | null {
  const values = event.exception?.values;
  if (!values?.length) return null;
  const { sdk } = event;
  return {
    type: undefined,
    event_id: matching(event.event_id, /^[0-9a-f]{32}$/),
    timestamp: typeof event.timestamp === 'number' ? event.timestamp : undefined,
    level: event.level && LEVELS.has(event.level) ? event.level : 'error',
    platform: 'javascript',
    environment: matching(event.environment, /^(development|preview|production)$/),
    release: appRelease(),
    // `never`: Sentry must not take the sender's address from the connection.
    sdk: sdk && { name: sdk.name, version: sdk.version, settings: { infer_ip: 'never' } },
    exception: { values: values.map((value) => exception(value, message)) },
    debug_meta: event.debug_meta && {
      images: event.debug_meta.images?.flatMap((image) =>
        image.type === 'sourcemap' ? [{ type: image.type, debug_id: matching(image.debug_id, /^[\w-]{1,100}$/) ?? '', code_file: script(image.code_file) ?? '' }] : [],
      ),
    },
    tags: { os: Platform.OS },
  };
}

type EventHint = Parameters<NonNullable<ReactNativeOptions['beforeSend']>>[1];

/** `beforeSend`: a new event, or nothing. It must not throw: the SDK would report that failure with its own text. */
export function scrubEvent(event: ErrorEvent, hint: EventHint): ErrorEvent | null {
  try {
    hint.attachments = [];
    const thrown = hint.originalException;
    const message = String((thrown as { message?: unknown } | null | undefined)?.message ?? thrown);
    const safe = safeEvent(event, message);
    if (safe && staleStack(thrown)) {
      for (const value of safe.exception?.values ?? []) for (const frame of value.stacktrace?.frames ?? []) delete frame.function;
    }
    return safe;
  } catch {
    return null;
  }
}

type Envelope = Parameters<NonNullable<ReturnType<NonNullable<ReactNativeOptions['transport']>>['send']>>[0];

/** Error events only, rebuilt. Attachments, transactions, sessions, logs, metrics, feedback and client reports are not sent. */
export function safeEnvelope(envelope: Envelope): Envelope | null {
  const [header, items] = envelope as unknown as [{ event_id?: string; sent_at?: string }, [{ type: string }, unknown][]];
  const safe = items.flatMap(([itemHeader, payload]) => {
    const event = itemHeader.type === 'event' ? safeEvent(payload as ErrorEvent) : null;
    return event ? [[{ type: 'event' }, event]] : [];
  });
  return safe.length ? ([{ event_id: header.event_id, sent_at: header.sent_at }, safe] as unknown as Envelope) : null;
}
