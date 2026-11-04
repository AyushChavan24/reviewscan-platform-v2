/** Review-writing suggestions (same packs as V2). Customers choose one only if it is true for them. */
import marketing from '../data/digital_marketing.json';
import { PLACEHOLDER_RE } from './validate';

export const INDUSTRIES: Record<string, string> = {
  general: 'General',
  digital_marketing: 'Digital marketing',
  restaurant: 'Restaurant & café',
  beauty: 'Beauty & wellness',
  healthcare: 'Healthcare',
  hotel: 'Hotel & hospitality',
  retail: 'Retail & shop',
  services: 'Professional services',
};

export const HEALTHCARE_BUSINESS_TYPES: Record<string, string> = {
  skin_hair_clinic: 'Skin & Hair Clinic',
  hair_transplant_clinic: 'Hair Transplant Clinic',
  dental_clinic: 'Dental Clinic',
  general_medical_clinic: 'General Medical Clinic',
  dermatology_clinic: 'Dermatology Clinic',
  other_healthcare_service: 'Other Healthcare Service',
};

type Pack = [title: string, category: string, text: string][];

const GENERAL: Pack = [
  ['Friendly team', 'General', 'The team at {business} was friendly and approachable throughout my visit.'],
  ['Clear explanations', 'General', 'I appreciated the clear explanations and straightforward answers to my questions.'],
  ['Helpful staff', 'General', 'The staff were helpful when I needed information about their services.'],
  ['Professional', 'General', 'My interaction with {business} was professional and pleasant.'],
  ['Easy to reach', 'Communication', 'It was easy to contact the team and discuss what I needed.'],
  ['Patient team', 'Communication', 'The team took time to listen and answer my questions patiently.'],
  ['Prompt reply', 'Communication', 'I received a timely response when I contacted {business}.'],
  ['Clear next steps', 'Communication', 'I appreciated how clearly the next steps were explained.'],
  ['Respectful service', 'Service', 'I felt listened to and treated respectfully by the team.'],
  ['Attentive staff', 'Service', 'The team was attentive to the questions I raised.'],
  ['Pleasant experience', 'Service', 'My experience with {business} was pleasant overall.'],
  ['Would recommend', 'Service', 'Based on my experience, I would recommend {business}.'],
];
const RESTAURANT: Pack = [
  ['Tasty food', 'Food', 'The food at {business} was tasty and freshly prepared.'],
  ['Good portions', 'Food', 'The portions were generous and the dishes were well presented.'],
  ['Friendly service', 'Service', 'The staff were friendly and made us feel welcome.'],
  ['Quick service', 'Service', 'Our order was served quickly and the team checked in on us.'],
  ['Clean space', 'Atmosphere', 'The place was clean and comfortable to sit in.'],
  ['Nice atmosphere', 'Atmosphere', 'I enjoyed the relaxed atmosphere at {business}.'],
  ['Good value', 'Value', 'I felt the prices were fair for the quality of food.'],
  ['Will return', 'Overall', 'I had a good meal at {business} and would happily come back.'],
];
const BEAUTY: Pack = [
  ['Happy with result', 'Results', 'I was happy with the result of my appointment at {business}.'],
  ['Listened carefully', 'Consultation', 'The stylist listened carefully to what I wanted before starting.'],
  ['Relaxing visit', 'Experience', 'My visit was relaxing and the team made me feel comfortable.'],
  ['Clean studio', 'Experience', 'The studio was clean and well organised.'],
  ['On time', 'Experience', 'My appointment started on time and nothing felt rushed.'],
  ['Helpful advice', 'Consultation', 'I received useful advice on caring for my look at home.'],
  ['Friendly staff', 'Service', 'Everyone at {business} was friendly and professional.'],
  ['Would recommend', 'Overall', 'I would recommend {business} to friends looking for a good salon.'],
];
const HEALTHCARE: Pack = [
  ['Clear explanation', 'Consultation', 'The doctor at {business} explained the information clearly and answered my questions.'],
  ['Helpful consultation', 'Consultation', 'I found the consultation helpful and felt listened to.'],
  ['Professional team', 'Staff', 'The team at {business} was professional and communicated clearly.'],
  ['Helpful reception', 'Staff', 'The reception team was helpful when arranging my appointment.'],
  ['Clean clinic', 'Clinic', 'The clinic was clean and the environment felt comfortable.'],
  ['Easy booking', 'Clinic', 'Booking my appointment was easy and well organised.'],
  ['Good follow-up', 'Service', 'The follow-up communication from {business} was clear and helpful.'],
  ['Well organised', 'Service', 'My appointment was well organised from arrival to follow-up.'],
];
const RETAIL: Pack = [
  ['Good selection', 'Products', '{business} had a good selection of products to choose from.'],
  ['Helpful staff', 'Service', 'The staff helped me find exactly what I was looking for.'],
  ['Fair prices', 'Value', 'The prices felt fair for the quality of the products.'],
  ['Easy checkout', 'Service', 'Checkout was quick and easy.'],
  ['Well organised', 'Store', 'The store was tidy and well organised.'],
  ['Good advice', 'Service', 'I received honest advice that helped me choose the right product.'],
  ['Will shop again', 'Overall', 'I had a good shopping experience and would visit {business} again.'],
];
const SERVICES: Pack = [
  ['Professional work', 'Quality', '{business} handled my work professionally and with care.'],
  ['Clear pricing', 'Communication', 'The pricing was explained clearly before any work started.'],
  ['Kept me updated', 'Communication', 'The team kept me updated throughout the process.'],
  ['On schedule', 'Delivery', 'The work was completed within the time we agreed.'],
  ['Knowledgeable', 'Quality', 'The team was knowledgeable and answered my questions clearly.'],
  ['Easy to work with', 'Experience', 'Working with {business} was straightforward and stress-free.'],
  ['Would recommend', 'Overall', 'I would recommend {business} to anyone needing similar help.'],
];
const PACKS: Record<string, Pack> = { general: GENERAL, restaurant: RESTAURANT, beauty: BEAUTY, healthcare: HEALTHCARE, retail: RETAIL, services: SERVICES };

export interface Suggestion {
  title: string;
  category: string;
  text: string;
}

export function defaultSuggestions(industry: string, businessName: string): Suggestion[] {
  const pack: Pack =
    industry === 'digital_marketing'
      ? (marketing as { title: string; category: string; text: string }[]).map((r) => [r.title, r.category, r.text])
      : PACKS[industry] ?? GENERAL;
  return pack.map(([title, category, text]) => ({ title, category, text: text.replaceAll('{business}', businessName) }));
}

/** Validate and normalise one suggestion; throws Error with a user-facing message. */
export function validateSuggestion(title: string, category: string, text: string): Suggestion {
  const t = title.trim();
  const c = category.trim() || 'General';
  const x = text.split(/\s+/).filter(Boolean).join(' ');
  if (t.length < 2 || t.length > 80) throw new Error('Each suggestion needs a short title (2–80 characters).');
  if (c.length > 40) throw new Error('Categories must be 40 characters or fewer.');
  if (x.length < 15 || x.length > 500) throw new Error('Suggestion text must be 15–500 characters.');
  if (PLACEHOLDER_RE.test(x) || PLACEHOLDER_RE.test(t)) throw new Error('Remove placeholder brackets such as [ ], { } or < > from suggestions.');
  return { title: t, category: c, text: x };
}

export function replaceSuggestionStatements(db: D1Database, businessId: number, rows: Suggestion[], now: string): D1PreparedStatement[] {
  return [
    db.prepare('DELETE FROM review_suggestions WHERE business_id = ?').bind(businessId),
    ...rows.map((r, i) =>
      db
        .prepare('INSERT INTO review_suggestions (business_id, title, category, text, position, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(businessId, r.title, r.category, r.text, i, now),
    ),
  ];
}
