/** Mobile-first customer flow: rating -> genuine details -> review/edit -> Google handoff. */
import type { FC } from 'hono/jsx';
import { raw } from 'hono/html';
import type { Business } from '../types';
import type { Lang } from '../lib/i18n';
import type { TagGroup } from '../lib/experience-tags';
import { safeJson } from '../lib/html';
import { textOn } from '../lib/qr';
import { safeHex } from '../lib/validate';
import { Icon } from './components';
import { Document } from './layout';

const Progress: FC<{ at: number }> = ({ at }) => <ol class="rv-progress" aria-label={`Step ${at} of 4`}>{['Rate', 'Details', 'Review', 'Google'].map((label, i) => <li class={i + 1 < at ? 'done' : i + 1 === at ? 'now' : ''}>{label}</li>)}</ol>;

export const ReviewPage: FC<{ b: Business; tagGroups: TagGroup[]; lang: Lang; nonce: string; formToken: string }> = ({ b, tagGroups, nonce, formToken }) => {
  const accent = safeHex(b.accent);
  const letter = ([...b.name.trim()][0] || 'R').toUpperCase();
  const config = { slug: b.slug, businessName: b.name, googleReviewUrl: b.google_review_url, generateEndpoint: `/api/r/${b.slug}/generate`, formToken };
  return <Document title={`${b.name} · Share your experience`} css={['ui', 'review']} modules={['review']} themeColor={accent} bodyClass="rv-body"
    head={<><meta name="description" content={`Write an honest review of ${b.name}.`} /><style nonce={nonce}>{raw(`:root{--brand:${accent};--on-brand:${textOn(accent)}}`)}</style><script type="application/json" id="rv-config">{raw(safeJson(config))}</script></>}>
    <a class="skip-link" href="#main">Skip to content</a>
    <main class="rv" id="main">
      <header class="rv-hero"><div class="rv-logo" aria-hidden="true">{b.logo_url ? <img src={b.logo_url} alt="" referrerpolicy="no-referrer" data-fallback={letter} /> : letter}</div><p class="rv-name">{b.name}</p>{b.location ? <p class="rv-place"><Icon name="map-pin" />{b.location}</p> : null}</header>
      <div class="rv-sheet">
        <section class="rv-step" data-step="rate" aria-labelledby="rate-title">
          <Progress at={1} /><h1 id="rate-title" class="rv-title">{b.welcome_message || 'How was your experience?'}</h1><p class="rv-lede">Choose the rating that genuinely reflects your experience.</p>
          <div class="rv-stars" role="radiogroup" aria-labelledby="rate-title">{[1, 2, 3, 4, 5].map((n) => <button type="button" class="rv-star" data-rating={n} role="radio" aria-label={`${n} star${n === 1 ? '' : 's'}`} aria-checked="false"><Icon name="star" size={46} /></button>)}</div>
          <div class="rv-word" id="rv-word" aria-live="polite"></div><button type="button" class="btn btn-primary btn-lg btn-block rv-cta" id="rv-rate-continue" disabled>Continue</button><p class="rv-help">All ratings can continue to Google. We never filter reviews by rating.</p><noscript><p class="rv-error">JavaScript is required for this review assistant.</p></noscript>
        </section>

        <section class="rv-step" data-step="tags" aria-labelledby="tags-title" hidden>
          <Progress at={2} /><button type="button" class="rv-back" data-go="rate"><Icon name="arrow-left" size={16} />Change rating</button><div class="rv-picked" data-picked></div>
          <h2 id="tags-title" class="rv-title">What stood out?</h2><p class="rv-lede">Select 2–5 helpful details. Positive, neutral and negative experiences are all welcome.</p><p class="rv-truth"><Icon name="badge-check" />Only select details that genuinely describe your experience. You can edit your review before posting.</p>
          <div class="rv-tag-groups">{tagGroups.map((group) => <fieldset class="rv-tag-group"><legend>{group.name}</legend><div class="rv-tags">{group.tags.map((tag) => <button type="button" class="rv-tag" data-tag={tag} aria-pressed="false"><Icon name="check" size={15} />{tag}</button>)}</div></fieldset>)}</div>
          <div class="field rv-comment"><label for="rv-comments">Anything else? <span class="optional">(optional)</span></label><textarea class="textarea" id="rv-comments" rows={3} maxlength={600} placeholder="Add a detail in your own words"></textarea><p class="hint"><span id="rv-detail-count">0 details selected</span> · Do not include private information.</p></div>
          <fieldset class="rv-length"><legend>Review length</legend><label><input type="radio" name="length" value="short" checked /> Short</label><label><input type="radio" name="length" value="medium" /> Medium</label></fieldset>
          <p class="rv-error" id="rv-generate-error" role="alert" hidden></p><button type="button" class="btn btn-primary btn-lg btn-block rv-cta" id="rv-generate"><Icon name="sparkles" />Generate my review</button><button type="button" class="btn btn-ghost btn-block" id="rv-write-own">Write my own review instead</button>
        </section>

        <section class="rv-step" data-step="preview" aria-labelledby="preview-title" hidden>
          <Progress at={3} /><button type="button" class="rv-back" data-go="tags"><Icon name="arrow-left" size={16} />Back to details</button><div class="rv-picked" data-picked></div><h2 id="preview-title" class="rv-title">Review and edit your draft</h2><p class="rv-lede">Make sure every detail is true and sounds like you.</p>
          <div class="rv-editor"><label class="rv-label" for="rv-text"><Icon name="square-pen" />Your review</label><textarea id="rv-text" class="textarea rv-textarea" rows={7} maxlength={2000} placeholder="Write your honest review here"></textarea><div class="rv-meta"><span>Your edits are never overwritten automatically.</span><span id="rv-count" class="num">0 / 2000</span></div></div>
          <p class="rv-error" id="rv-preview-error" role="alert" hidden></p><button type="button" class="btn btn-primary btn-lg btn-block rv-cta" id="rv-approve">Approve review</button><button type="button" class="btn btn-secondary btn-block" id="rv-regenerate"><Icon name="refresh-cw" />Regenerate draft</button><p class="rv-help" id="rv-duplicate-note" hidden>The wording may resemble another draft because the selected experiences are similar. You can edit it before continuing.</p>
        </section>

        <section class="rv-step rv-done" data-step="handoff" aria-labelledby="handoff-title" hidden tabindex={-1}>
          <Progress at={4} /><span class="rv-done-icon"><Icon name="clipboard-check" /></span><h2 id="handoff-title" class="rv-title">Your review is ready</h2><p class="rv-lede" id="rv-copy-status">Copy your review, then open Google and paste it. You choose the star rating on Google and publish it yourself.</p>
          <button type="button" class="btn btn-primary btn-lg btn-block" id="rv-copy-open"><Icon name="copy" />Copy Review &amp; Open Google</button><button type="button" class="btn btn-secondary btn-block" id="rv-copy"><Icon name="clipboard" />Copy review</button>
          {b.google_review_url ? <a class="btn btn-ghost btn-block" id="rv-open-google" href={b.google_review_url} target="_blank" rel="noopener noreferrer">Open Google Reviews<Icon name="arrow-up-right" size={16} /></a> : <p class="rv-error">This business has not configured its Google review destination yet.</p>}
          <div class="rv-copybox" id="rv-copy-fallback" hidden><label for="rv-final-text">If copying is blocked, select and copy this text manually:</label><textarea class="textarea" readonly id="rv-final-text" rows={6}></textarea></div><button type="button" class="rv-link" data-go="preview">Edit review</button><p class="rv-help">Opening Google does not publish anything. ReviewScan cannot see or submit your Google review.</p>
        </section>

        <footer class="rv-foot"><a href="/privacy">Privacy</a>{b.website ? <a href={b.website} target="_blank" rel="noopener noreferrer">Business website</a> : null}<span>Powered by ReviewScan</span></footer>
      </div>
    </main><div class="toasts" id="toasts" aria-live="polite"></div>
  </Document>;
};

export const PausedPage: FC<{ b: Business; nonce: string }> = ({ b, nonce }) => { const accent = safeHex(b.accent); return <Document title={`${b.name} · Paused`} css={['ui', 'review']} bodyClass="rv-body" themeColor={accent} head={<style nonce={nonce}>{raw(`:root{--brand:${accent};--on-brand:${textOn(accent)}}`)}</style>}><main class="rv" id="main"><header class="rv-hero"><div class="rv-logo" aria-hidden="true">{([...b.name][0] || 'R').toUpperCase()}</div><p class="rv-name">{b.name}</p></header><div class="rv-sheet"><section class="rv-step rv-done"><span class="rv-done-icon"><Icon name="hourglass" /></span><h1 class="rv-title">This review page is paused</h1><p class="rv-lede">{b.name} isn't collecting reviews here right now.</p></section></div></main></Document>; };

export const PrivacyPage: FC = () => <Document title="Privacy · ReviewScan" css={['ui', 'review']} bodyClass="rv-body"><main class="rv-plain" id="main"><h1>Privacy information</h1><p>ReviewScan helps you write an honest review from details you choose. You review and edit the text before deciding whether to open Google.</p><h2>AI review assistance</h2><p>Your selected details and optional comment are sent to Cloudflare Workers AI only when you press Generate. ReviewScan stores operational usage records and one-way draft fingerprints to reduce repetition, but does not retain your full comment or generated draft in its database.</p><h2>Posting on Google</h2><p>ReviewScan can copy approved text and open Google's review page. You choose the rating, paste the text, and publish it yourself. ReviewScan cannot post or confirm publication.</p><h2>Abuse prevention</h2><p>We store a one-way keyed hash of the network address for rate limiting. Draft fingerprints expire after the configured retention period, initially 90 days.</p><h2>Cookies</h2><p>Public review pages do not use tracking or advertising cookies. Secure sign-in cookies are used only by authorised operators and business owners.</p></main></Document>;
