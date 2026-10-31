import test from 'node:test';
import assert from 'node:assert/strict';
import { validReviewUrl, hasPlaceholders, routeForRating, categoriesOf, reviewProblem, feedbackProblem } from '../../app/static/js/review-core.mjs';

test('google review URLs', () => {
  assert.ok(validReviewUrl('https://g.page/r/abc/review'));
  assert.ok(validReviewUrl('https://search.google.com/local/writereview?placeid=x'));
  assert.ok(validReviewUrl('https://maps.app.goo.gl/x'));
  assert.ok(!validReviewUrl('http://g.page/r/abc'));
  assert.ok(!validReviewUrl('https://g.page.evil.com/r'));
  assert.ok(!validReviewUrl('javascript:alert(1)'));
  assert.ok(!validReviewUrl(''));
});

test('ratings route without gating', () => {
  assert.equal(routeForRating(1), 'feedback');
  assert.equal(routeForRating(2), 'feedback');
  assert.equal(routeForRating(3), 'feedback');
  assert.equal(routeForRating(4), 'review');
  assert.equal(routeForRating(5), 'review');
});

test('placeholders are detected', () => {
  assert.ok(hasPlaceholders('I loved the [dish]'));
  assert.ok(hasPlaceholders('Thanks {business}'));
  assert.ok(!hasPlaceholders('Friendly team and quick service.'));
});

test('review validation', () => {
  assert.match(reviewProblem('short', true), /15 characters/);
  assert.match(reviewProblem('The [service] was great overall.', true), /placeholder/);
  assert.match(reviewProblem('The service was great overall.', false), /Tick the box/);
  assert.equal(reviewProblem('The service was great overall.', true), null);
});

test('feedback validation', () => {
  assert.equal(feedbackProblem('too short', '').field, 'message');
  assert.equal(feedbackProblem('This is long enough to send.', 'bad@').field, 'email');
  assert.equal(feedbackProblem('This is long enough to send.', ''), null);
  assert.equal(feedbackProblem('This is long enough to send.', 'a@b.co'), null);
});

test('categories keep first-seen order', () => {
  assert.deepEqual(categoriesOf([{ category: 'Food' }, { category: 'Service' }, { category: 'Food' }]), ['Food', 'Service']);
});
