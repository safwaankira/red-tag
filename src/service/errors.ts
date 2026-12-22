export type ErrorCode =
  | 'bad_input'
  | 'not_found'
  | 'no_permission'
  | 'rate_limited'
  | 'jira_error'
  | 'busy'
  | 'closed'
  | 'gate'
  | 'note_required'
  | 'note_too_long'
  | 'already_answered'
  | 'not_allowed'
  | 'setup'
  | 'daily_limit'
  | 'unexpected';

/** An expected failure with a message that is safe and useful to show the user. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    /** HTTP status from Jira, when that is where it came from. */
    readonly status?: number,
  ) {
    super(message);
    this.name = 'AppError';
  }
}
