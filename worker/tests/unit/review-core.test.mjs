import test from 'node:test';
import assert from 'node:assert/strict';
import { categoriesOf, feedbackProblem, hasPlaceholders, reviewProblem, routeForRating, validReviewUrl } from '../../public/static/js/review-core.mjs';

test('only official Google review destinations are accepted', () => {
  assert.ok(validReviewUrl('https://g.page/r/abc/review'));
  assert.ok(validReviewUrl('https://search.google.com/local/writereview?placeid=x'));
  assert.ok(validReviewUrl('https://maps.app.goo.gl/x'));
  for (const bad of ['http://g.page/r/abc', 'https://g.page.evil.com/r', 'javascript:alert(1)', 'https://user:pw@g.page/r', '']) {
    assert.equal(validReviewUrl(bad), false, bad);
  }
});

test('every rating gets a route, and low ratings are not blocked from Google', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(routeForRating), ['feedback', 'feedback', 'feedback', 'review', 'review']);
});

test('placeholders are detected', () => {
  assert.ok(hasPlaceholders('I loved the [dish]'));
  assert.ok(hasPlaceholders('Thanks {business}'));
  assert.ok(!hasPlaceholders('Friendly team and quick service.'));
});

test('review validation returns translation keys', () => {
  assert.equal(reviewProblem('short', true), 'errChoose');
  assert.equal(reviewProblem('The [service] was great overall.', true), 'errPlaceholder');
  assert.equal(reviewProblem('The service was great overall.', false), 'errConfirm');
  assert.equal(reviewProblem('The service was great overall.', true), null);
});

test('feedback validation', () => {
  assert.equal(feedbackProblem('too short', '', '').field, 'message');
  assert.equal(feedbackProblem('This is long enough to send.', 'bad@', '').field, 'email');
  assert.equal(feedbackProblem('This is long enough to send.', '', 'call me').field, 'phone');
  assert.equal(feedbackProblem('This is long enough to send.', 'a@b.co', '+91 98765 43210'), null);
});

test('categories keep first-seen order', () => {
  assert.deepEqual(categoriesOf([{ category: 'Food' }, { category: 'Service' }, { category: 'Food' }]), ['Food', 'Service']);
});
