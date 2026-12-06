import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, errorText } from './api.ts';
import { t } from './i18n.ts';

test('a throttled answer shows the try-again copy, not the server wording', () => {
  assert.equal(errorText(new ApiError(429, 'Too many answers from this device.')), t('common.tooMany'));
});

test('other failures keep their own message', () => {
  assert.equal(errorText(new ApiError(404, 'Shift not found.')), 'Shift not found.');
  assert.equal(errorText(new Error('This link is invalid or has expired.')), 'This link is invalid or has expired.');
  assert.equal(errorText('not an error'), t('common.error'));
});
