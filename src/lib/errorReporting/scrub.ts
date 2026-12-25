import type { ErrorEvent, Exception, ReactNativeOptions, StackFrame } from '@sentry/react-native';
import { Platform } from 'react-native';

/**
 * What leaves the app is built here from a short list; everything else on an event is left behind (messages, user,
 * request, breadcrumbs, contexts, tags, extras, attachments, variables). An error's message can repeat what a person
 * typed or what the server said, so none is sent: the error's kind and where it happened are.
 */
const TYPES = new Set([
  'Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'URIError', 'EvalError', 'AggregateError', 'ApiError',
  'AbortError', 'TimeoutError', 'NetworkError', 'SecurityError', 'InvalidStateError', 'QuotaExceededError', 'ChunkLoadError',
]);
/** A name from code: no spaces (but `new X`, `async x`), no @, so no name, address or sentence. */
const FUNCTION = /^(?:(?:new|async) )?[\w$.<>[\]?]{1,100}$/;
const MECHANISM = /^[a-z_.]{1,60}$/i;

/** The names the app's own script has, built or served. */
const BUNDLE = /^(?:[\w.()[\]+-]{1,80}-[0-9a-f]{32}\.js|main\.jsbundle|index\.android\.bundle|index\.bundle|entry\.bundle)$/;

/** The script's file name only: a path or address can carry a person's id or what they searched for. */
function script(address: string | undefined): string | undefined {
  const name = address?.split(/[?#]/)[0].split('/').pop();
  return name && BUNDLE.test(name) ? `app:///${name}` : undefined;
}

/**
 * A stack starts with the error's message, and the SDK reads any line shaped like a frame as one. So a frame needs the
 * app's own script name and a position, and one whose position is written in the message is left out.
 */
function frames(list: StackFrame[] | undefined, message: string): StackFrame[] {
  return (list ?? []).flatMap((frame) => {
    const filename = script(frame.filename);
    const { lineno, colno } = frame;
    if (!filename || lineno === undefined || colno === undefined || message.includes(`:${lineno}:${colno}`)) return [];
    return [{ filename, function: frame.function && FUNCTION.test(frame.function) ? frame.function : undefined, lineno, colno, in_app: frame.in_app }];
  });
}

function exception({ type, mechanism, stacktrace }: Exception, message: string): Exception {
  return {
    type: type && TYPES.has(type) ? type : 'Error',
    mechanism: mechanism && { type: MECHANISM.test(mechanism.type) ? mechanism.type : 'generic', handled: mechanism.handled },
    stacktrace: { frames: frames(stacktrace?.frames, message) },
  };
}

type EventHint = Parameters<NonNullable<ReactNativeOptions['beforeSend']>>[1];

/** `beforeSend`: a new event, or nothing. It must not throw: the SDK would report that failure with its own text. */
export function scrubEvent(event: ErrorEvent, hint: EventHint): ErrorEvent | null {
  try {
    hint.attachments = [];
    const values = event.exception?.values;
    if (!values?.length) return null;
    const thrown = hint.originalException;
    const message = String((thrown as { message?: unknown } | null | undefined)?.message ?? thrown);
    return {
      type: undefined,
      event_id: event.event_id,
      timestamp: event.timestamp,
      level: event.level,
      platform: 'javascript',
      environment: event.environment,
      exception: { values: values.map((value) => exception(value, message)) },
      debug_meta: event.debug_meta && {
        images: event.debug_meta.images?.flatMap((image) =>
          image.type === 'sourcemap' ? [{ type: image.type, debug_id: image.debug_id, code_file: script(image.code_file) ?? '' }] : [],
        ),
      },
      tags: { os: Platform.OS },
    };
  } catch {
    return null;
  }
}
