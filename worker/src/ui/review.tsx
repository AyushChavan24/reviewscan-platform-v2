/** Customer review experience: rate → write (4–5★) or tell us (1–3★) → Google handoff / thanks. */
import type { FC } from 'hono/jsx';
import { raw } from 'hono/html';
import type { Business } from '../types';
import { LANGS, type Lang, STRINGS, TOPICS } from '../lib/i18n';
import { safeJson } from '../lib/html';
import { textOn } from '../lib/qr';
import type { Suggestion } from '../lib/suggestions';
import { safeHex } from '../lib/validate';
import { Icon } from './components';
import { Document } from './layout';

export const ReviewPage: FC<{ b: Business; suggestions: Suggestion[]; lang: Lang; nonce: string; formToken: string }> = ({ b, suggestions, lang, nonce, formToken }) => {
  const t = STRINGS[lang];
  const accent = safeHex(b.accent);
  const letter = ([...b.name.trim()][0] || 'R').toUpperCase();
  const google = b.google_review_url;
  const config = {
    slug: b.slug,
    lang,
    googleReviewUrl: google,
    feedbackEndpoint: `/api/r/${b.slug}/feedback`,
    formToken,
    suggestions,
    strings: STRINGS,
  };
  const StepDots: FC<{ at: number }> = ({ at }) => (
    <ol class="rv-progress" aria-label={`Step ${at} of 3`}>
      {[t.step1, t.step2, t.step3].map((label, i) => (
        <li class={i + 1 < at ? 'done' : i + 1 === at ? 'now' : ''} data-i18n={`step${i + 1}`}>{label}</li>
      ))}
    </ol>
  );
  return (
    <Document
      title={`${b.name} · ${t.rateTitle}`}
      css={['ui', 'review']}
      modules={['review']}
      themeColor={accent}
      bodyClass="rv-body"
      head={
        <>
          <meta name="description" content={`Rate your visit to ${b.name}.`} />
          <style nonce={nonce}>{raw(`:root{--brand:${accent};--on-brand:${textOn(accent)}}`)}</style>
          <script type="application/json" id="rv-config">{raw(safeJson(config))}</script>
        </>
      }
    >
      <main class="rv" id="main" lang={lang}>
        <header class="rv-hero">
          <div class="rv-topbar">
            <label class="rv-lang">
              <span class="sr-only" data-i18n="language">{t.language}</span>
              <Icon name="languages" cls="l" />
              <select id="rv-lang" aria-label={t.language}>
                {Object.entries(LANGS).map(([k, label]) => <option value={k} selected={k === lang}>{label}</option>)}
              </select>
              <Icon name="chevron-down" cls="r" />
            </label>
          </div>
          <div class="rv-logo" aria-hidden="true">
            {b.logo_url ? <img src={b.logo_url} alt="" referrerpolicy="no-referrer" data-fallback={letter} /> : letter}
          </div>
          <p class="rv-name">{b.name}</p>
          {b.location ? <p class="rv-place"><Icon name="map-pin" />{b.location}</p> : null}
        </header>

        <div class="rv-sheet">
          {/* Step 1 — rate */}
          <section class="rv-step" data-step="rate" aria-labelledby="rate-title">
            <StepDots at={1} />
            <h1 id="rate-title" class="rv-title" data-i18n={b.welcome_message ? undefined : 'rateTitle'}>{b.welcome_message || t.rateTitle}</h1>
            <p class="rv-lede" data-i18n="rateHint">{t.rateHint}</p>
            <div class="rv-stars" role="group" aria-labelledby="rate-title">
              {[1, 2, 3, 4, 5].map((n) => (
                <button type="button" class="rv-star" data-rating={n} aria-label={`${n} / 5, ${t[`w${n}` as 'w1']}`} aria-pressed="false">
                  <Icon name="star" size={46} />
                </button>
              ))}
            </div>
            <div class="rv-word" aria-live="polite"><span id="rv-word"></span></div>
            <p class="rv-assure">
              <span><Icon name="badge-check" /><span data-i18n="noAccount">{t.noAccount}</span></span>
              <span><Icon name="lock" /><span data-i18n="private">{t.private}</span></span>
            </p>
            <noscript><p class="rv-error">This page needs JavaScript to record your rating.</p></noscript>
          </section>

          {/* Step 2 — review on Google (4–5★) */}
          <section class="rv-step" data-step="review" aria-labelledby="review-title" hidden>
            <StepDots at={2} />
            <button type="button" class="rv-back" data-go="rate"><Icon name="arrow-left" size={16} /><span data-i18n="changeRating">{t.changeRating}</span></button>
            <div class="rv-picked" data-picked></div>
            <h2 id="review-title" class="rv-title" data-i18n="reviewTitle">{t.reviewTitle}</h2>
            {google ? (
              <>
                <p class="rv-lede" data-i18n="reviewLede">{t.reviewLede}</p>
                <div class="rv-chips" role="group" aria-label="Filter ideas" data-chips hidden></div>
                <div class="rv-cards" role="radiogroup" aria-labelledby="review-title" data-cards></div>
                <div class="rv-editor">
                  <label class="rv-label" for="rv-text"><Icon name="square-pen" /><span data-i18n="yourReview">{t.yourReview}</span></label>
                  <textarea id="rv-text" class="textarea rv-textarea" rows={5} maxlength={2000} data-i18n-placeholder="reviewPlaceholder" placeholder={t.reviewPlaceholder} aria-describedby="rv-text-hint rv-count"></textarea>
                  <div class="rv-meta"><span id="rv-text-hint" data-i18n="editHint">{t.editHint}</span><span id="rv-count" class="num">0 / 2000</span></div>
                  <label class="check rv-confirm"><input type="checkbox" id="rv-confirm" /><span data-i18n="confirmOwn">{t.confirmOwn}</span></label>
                  <p class="rv-error" role="alert" data-review-error hidden></p>
                </div>
                <div class="rv-dock">
                  <button type="button" class="btn btn-primary btn-lg btn-block rv-cta" id="rv-copy"><Icon name="copy" /><span data-i18n="copyPost">{t.copyPost}</span></button>
                </div>
                <p class="rv-help" data-i18n="copyHelp">{t.copyHelp}</p>
                <a class="btn btn-ghost btn-block" href={google} target="_blank" rel="noopener noreferrer" data-google-direct><span data-i18n="writeOwn">{t.writeOwn}</span><Icon name="arrow-up-right" size={16} /></a>
                <button type="button" class="rv-link" data-go="feedback"><span data-i18n="privateInstead">{t.privateInstead}</span></button>
              </>
            ) : (
              <>
                <p class="rv-lede" data-i18n="noGoogle">{t.noGoogle}</p>
                <button type="button" class="btn btn-primary btn-lg btn-block" data-go="feedback"><span data-i18n="privateInstead">{t.privateInstead}</span></button>
              </>
            )}
          </section>

          {/* Step 2b — private feedback (1–3★, or by choice) */}
          <section class="rv-step" data-step="feedback" aria-labelledby="feedback-title" hidden>
            <StepDots at={2} />
            <button type="button" class="rv-back" data-go="rate"><Icon name="arrow-left" size={16} /><span data-i18n="changeRating">{t.changeRating}</span></button>
            <div class="rv-picked" data-picked></div>
            <h2 id="feedback-title" class="rv-title" data-i18n="feedbackTitle">{t.feedbackTitle}</h2>
            <p class="rv-lede" data-i18n="feedbackLede">{t.feedbackLede}</p>
            <form class="rv-form" id="rv-form" novalidate>
              <fieldset class="rv-topics">
                <legend><span data-i18n="topicsLabel">{t.topicsLabel}</span> <span class="optional" data-i18n="optional">{t.optional}</span></legend>
                {TOPICS.map(([key, label]) => (
                  <label class="rv-topic"><input type="checkbox" name="topics" value={key} /><span><Icon name="check" /><span data-i18n={label}>{t[label]}</span></span></label>
                ))}
              </fieldset>
              <div class="field">
                <label for="fb-message" data-i18n="messageLabel">{t.messageLabel}</label>
                <textarea class="textarea" id="fb-message" name="message" rows={6} maxlength={3000} required data-i18n-placeholder="messagePlaceholder" placeholder={t.messagePlaceholder} aria-describedby="fb-message-hint"></textarea>
                <p class="hint" id="fb-message-hint" data-i18n="messageHint">{t.messageHint}</p>
                <p class="field-error" id="fb-message-error" hidden></p>
              </div>
              <p class="hint" data-i18n="contactHint">{t.contactHint}</p>
              <div class="field">
                <label for="fb-name"><span data-i18n="nameLabel">{t.nameLabel}</span> <span class="optional" data-i18n="optional">{t.optional}</span></label>
                <input class="input" id="fb-name" name="name" maxlength={80} autocomplete="name" />
              </div>
              <div class="rv-two">
                <div class="field">
                  <label for="fb-email"><span data-i18n="emailLabel">{t.emailLabel}</span> <span class="optional" data-i18n="optional">{t.optional}</span></label>
                  <input class="input" id="fb-email" name="email" type="email" maxlength={254} autocomplete="email" inputmode="email" />
                  <p class="field-error" id="fb-email-error" hidden></p>
                </div>
                <div class="field">
                  <label for="fb-phone"><span data-i18n="phoneLabel">{t.phoneLabel}</span> <span class="optional" data-i18n="optional">{t.optional}</span></label>
                  <input class="input" id="fb-phone" name="phone" type="tel" maxlength={30} autocomplete="tel" inputmode="tel" />
                  <p class="field-error" id="fb-phone-error" hidden></p>
                </div>
              </div>
              <div class="rv-hp" aria-hidden="true"><label for="fb-website">Leave this empty</label><input id="fb-website" name="website" tabindex={-1} autocomplete="off" /></div>
              <p class="rv-privacy"><Icon name="shield-check" /><span data-i18n="privacyNote">{t.privacyNote}</span></p>
              <div class="rv-error" role="alert" data-feedback-error hidden></div>
              <button class="btn btn-primary btn-lg btn-block rv-cta" type="submit" id="fb-submit"><Icon name="send" /><span data-i18n="sendPrivately">{t.sendPrivately}</span></button>
            </form>
            {google ? (
              <div class="rv-public">
                <p data-i18n="publicTitle">{t.publicTitle}</p>
                <a class="btn btn-secondary btn-block" href={google} target="_blank" rel="noopener noreferrer"><span data-i18n="writeGoogle">{t.writeGoogle}</span><Icon name="arrow-up-right" size={16} /></a>
              </div>
            ) : null}
          </section>

          {/* Step 3 — Google handoff */}
          <section class="rv-step rv-done" data-step="copied" aria-labelledby="copied-title" hidden tabindex={-1}>
            <StepDots at={3} />
            <span class="rv-done-icon"><Icon name="clipboard-check" /></span>
            <h2 id="copied-title" class="rv-title" data-i18n="copiedTitle">{t.copiedTitle}</h2>
            <ol class="rv-steps">
              <li data-i18n="copiedS1">{t.copiedS1}</li>
              <li data-i18n="copiedS2">{t.copiedS2}</li>
              <li data-i18n="copiedS3">{t.copiedS3}</li>
            </ol>
            {google ? <a class="btn btn-primary btn-lg" href={google} target="_blank" rel="noopener noreferrer"><span data-i18n="openAgain">{t.openAgain}</span><Icon name="arrow-up-right" size={16} /></a> : null}
            <details class="rv-copybox" id="rv-copybox">
              <summary data-i18n="showText">{t.showText}</summary>
              <textarea class="textarea" readonly id="rv-copied" aria-label={t.yourReview}></textarea>
            </details>
            <button type="button" class="rv-link" data-go="rate"><span data-i18n="startOver">{t.startOver}</span></button>
          </section>

          {/* Step 3b — thanks */}
          <section class="rv-step rv-done" data-step="thanks" aria-labelledby="thanks-title" hidden tabindex={-1}>
            <StepDots at={3} />
            <span class="rv-done-icon"><Icon name="check" /></span>
            <h2 id="thanks-title" class="rv-title" data-i18n="thanksTitle">{t.thanksTitle}</h2>
            <p class="rv-lede"><span data-i18n="thanksText">{t.thanksText}</span> <span data-reply-note hidden data-i18n="thanksReply">{t.thanksReply}</span></p>
            {google ? <a class="btn btn-secondary btn-lg" href={google} target="_blank" rel="noopener noreferrer"><span data-i18n="alsoGoogle">{t.alsoGoogle}</span><Icon name="arrow-up-right" size={16} /></a> : null}
            <button type="button" class="rv-link" data-go="rate"><span data-i18n="done">{t.done}</span></button>
          </section>

          <footer class="rv-foot">
            <a href="/privacy" data-i18n="privacy">{t.privacy}</a>
            {b.website ? <a href={b.website} target="_blank" rel="noopener noreferrer" data-i18n="website">{t.website}</a> : null}
            <span data-i18n="footer">{t.footer}</span>
          </footer>
        </div>
      </main>
      <div class="toasts" id="toasts" aria-live="polite"></div>
    </Document>
  );
};

export const PausedPage: FC<{ b: Business; nonce: string }> = ({ b, nonce }) => {
  const accent = safeHex(b.accent);
  return (
    <Document title={`${b.name} · Paused`} css={['ui', 'review']} bodyClass="rv-body" themeColor={accent}
      head={<style nonce={nonce}>{raw(`:root{--brand:${accent};--on-brand:${textOn(accent)}}`)}</style>}>
      <main class="rv" id="main">
        <header class="rv-hero"><div class="rv-logo" aria-hidden="true">{([...b.name][0] || 'R').toUpperCase()}</div><p class="rv-name">{b.name}</p></header>
        <div class="rv-sheet">
          <section class="rv-step rv-done">
            <span class="rv-done-icon"><Icon name="hourglass" /></span>
            <h1 class="rv-title">This review page is paused</h1>
            <p class="rv-lede">{b.name} isn't collecting reviews here right now. Please check back later or contact the business directly.</p>
            {b.website ? <a class="btn btn-secondary btn-lg" href={b.website} target="_blank" rel="noopener noreferrer">Visit website</a> : null}
          </section>
          <footer class="rv-foot"><a href="/privacy">Privacy</a></footer>
        </div>
      </main>
    </Document>
  );
};

export const PrivacyPage: FC = () => (
  <Document title="Privacy · ReviewScan" css={['ui', 'review']} bodyClass="rv-body">
    <main class="rv-plain" id="main">
      <h1>Privacy information</h1>
      <p>This page explains what happens when you use a ReviewScan review page after scanning a business's QR code.</p>
      <h2>Posting on Google</h2>
      <p>If you choose to post on Google, ReviewScan copies the text you chose to your device's clipboard and opens Google's review page. You decide whether to paste and publish it. Google handles your review under its own terms and privacy policy. ReviewScan cannot post reviews for you and does not see what you publish.</p>
      <h2>Private feedback</h2>
      <p>If you send private feedback, we store your star rating, your message, the topics you tick, and your name, email or phone number only if you choose to give them. The business you reviewed and the platform administrator can read it, and the owner may receive a copy by email. Private feedback is never published.</p>
      <h2>Abuse prevention</h2>
      <p>To limit spam we store a one-way, keyed hash of your IP address with each private message. It can't be turned back into your IP address. Cloudflare, our hosting provider, may keep standard security logs.</p>
      <h2>Cookies</h2>
      <p>Review pages set one optional cookie that remembers your language choice. They don't set tracking or advertising cookies. Sign-in cookies are used only by business owners and administrators.</p>
      <h2>Your choices</h2>
      <p>You don't need to give your name, email or phone number to send feedback. To ask for a copy, correction or deletion of feedback you sent, contact the business directly; they can ask the platform administrator to act on it.</p>
    </main>
  </Document>
);
