-- DEMO DATA ONLY — for local development, visual tests and screenshots.
-- Never run against a production database (use: npm run db:seed:demo:local).
-- Contains no user accounts or passwords: create the admin through /setup.
-- All names, messages and emails below are invented examples.

INSERT INTO businesses (id, slug, name, industry, location, website, google_review_url, owner_email, logo_url, accent, welcome_message, active, created_at, updated_at) VALUES
 (101, 'makeit-digital-media', 'MakeIt Digital Media', 'digital_marketing', 'Pune, Maharashtra', 'https://makeit.example.com', 'https://g.page/r/DEMO-makeit/review', 'owner@makeit.example.com', '', '#5036F5', '', 1, datetime('now', '-12 days'), datetime('now', '-2 days')),
 (102, 'bloom-beauty-studio', 'Bloom Beauty Studio', 'beauty', 'Baner, Pune', 'https://bloom.example.com', 'https://g.page/r/DEMO-bloom/review', 'hello@bloom.example.com', '', '#BE185D', 'Thanks for visiting Bloom! How was your appointment?', 1, datetime('now', '-9 days'), datetime('now', '-9 days')),
 (103, 'chai-point-cafe', 'Chai Point Café', 'restaurant', 'Kothrud, Pune', '', 'https://g.page/r/DEMO-chai/review', '', '', '#B45309', '', 1, datetime('now', '-6 days'), datetime('now', '-6 days')),
 (104, 'northwind-repairs', 'Northwind Repairs', 'services', 'Hinjewadi, Pune', '', '', 'desk@northwind.example.com', '', '#0F766E', '', 0, datetime('now', '-3 days'), datetime('now', '-3 days'));

INSERT INTO review_suggestions (business_id, title, category, text, position, created_at) VALUES
 (101, 'Clear SEO guidance', 'SEO', 'I had a good experience discussing SEO with MakeIt Digital Media. The team listened to my requirements and explained the process clearly.', 0, datetime('now')),
 (101, 'Local SEO support', 'SEO', 'MakeIt Digital Media gave us helpful guidance on local search. I appreciated their clear explanations and practical suggestions.', 1, datetime('now')),
 (101, 'Creative ideas', 'Social media', 'I liked the fresh ideas MakeIt Digital Media shared for our social media presence. The discussion was creative and easy to follow.', 2, datetime('now')),
 (101, 'Content planning', 'Social media', 'I appreciated the structured way the team discussed social media content. Their ideas helped make our planning conversations more productive.', 3, datetime('now')),
 (101, 'Website ideas', 'Websites', 'I liked MakeIt Digital Media’s approach to our website discussion. The team paid attention to my ideas and offered thoughtful suggestions.', 4, datetime('now')),
 (101, 'Reels planning', 'Video & reels', 'The MakeIt Digital Media team brought creative ideas to our reels discussion. I liked their enthusiasm and collaborative approach.', 5, datetime('now')),
 (101, 'Friendly team', 'General', 'Overall, I had a good experience with MakeIt Digital Media. The team was polite, approachable and easy to communicate with.', 6, datetime('now')),
 (101, 'Helpful discussion', 'General', 'I found the MakeIt Digital Media team helpful during our discussion. Their explanations were clear and the conversation was productive.', 7, datetime('now')),
 (102, 'Happy with result', 'Results', 'I was happy with the result of my appointment at Bloom Beauty Studio.', 0, datetime('now')),
 (102, 'Listened carefully', 'Consultation', 'The stylist listened carefully to what I wanted before starting.', 1, datetime('now')),
 (102, 'Relaxing visit', 'Experience', 'My visit was relaxing and the team made me feel comfortable.', 2, datetime('now')),
 (102, 'Clean studio', 'Experience', 'The studio was clean and well organised.', 3, datetime('now')),
 (102, 'Helpful advice', 'Consultation', 'I received useful advice on caring for my look at home.', 4, datetime('now')),
 (102, 'Would recommend', 'Overall', 'I would recommend Bloom Beauty Studio to friends looking for a good salon.', 5, datetime('now')),
 (103, 'Tasty food', 'Food', 'The food at Chai Point Café was tasty and freshly prepared.', 0, datetime('now')),
 (103, 'Quick service', 'Service', 'Our order was served quickly and the team checked in on us.', 1, datetime('now')),
 (103, 'Nice atmosphere', 'Atmosphere', 'I enjoyed the relaxed atmosphere at Chai Point Café.', 2, datetime('now')),
 (104, 'Professional work', 'Quality', 'Northwind Repairs handled my work professionally and with care.', 0, datetime('now'));

INSERT INTO feedback (business_id, rating, message, name, email, phone, topics, ip_hash, read_at, email_status, email_attempts, email_error, email_error_permanent, email_last_attempt_at, email_sent_at, created_at) VALUES
 (101, 2, 'The reels draft arrived two days later than we agreed. Please keep me posted on timelines.', 'Priya S.', 'priya@example.com', '+91 98765 43210', 'wait,service', 'demo', NULL, 'sent', 1, '', 0, datetime('now', '-2 hours'), datetime('now', '-2 hours'), datetime('now', '-2 hours')),
 (101, 3, 'Good ideas in the meeting but the follow-up email never came.', '', '', '', 'service', 'demo', datetime('now', '-20 hours'), 'failed', 2, 'Timed out talking to the mail server.', 0, datetime('now', '-1 days'), NULL, datetime('now', '-1 days')),
 (101, 1, 'I was billed twice for the same month. Please call me back.', 'Rahul', 'rahul@example.com', '+91 91234 56789', 'price', 'demo', NULL, 'pending', 0, 'Email delivery is not configured on this server yet.', 0, NULL, NULL, datetime('now', '-2 days')),
 (102, 3, 'The salon was lovely but my appointment started 25 minutes late.', 'Ananya', '', '', 'wait', 'demo', datetime('now', '-1 days'), 'sent', 1, '', 0, datetime('now', '-1 days', '-3 hours'), datetime('now', '-1 days', '-3 hours'), datetime('now', '-1 days', '-3 hours')),
 (103, 2, 'Tea was cold and the table was not cleaned before we sat down.', '', '', '', 'quality,cleanliness', 'demo', NULL, 'pending', 0, 'This business has no owner notification email.', 0, NULL, NULL, datetime('now', '-3 days')),
 (101, 3, 'Website mock-ups looked good but the colours were not what we discussed.', 'Neha', 'neha@example.com', '', 'quality', 'demo', datetime('now', '-4 days'), 'sent', 1, '', 0, datetime('now', '-5 days'), datetime('now', '-5 days'), datetime('now', '-5 days'));

INSERT INTO audit_logs (actor_id, actor_email, action, target_type, target_id, detail, created_at) VALUES
 (NULL, 'demo@reviewscan.example', 'business.created', 'business', 101, 'makeit-digital-media', datetime('now', '-12 days')),
 (NULL, 'demo@reviewscan.example', 'business.created', 'business', 102, 'bloom-beauty-studio', datetime('now', '-9 days')),
 (NULL, 'demo@reviewscan.example', 'business.created', 'business', 103, 'chai-point-cafe', datetime('now', '-6 days')),
 (NULL, 'demo@reviewscan.example', 'business.created', 'business', 104, 'northwind-repairs', datetime('now', '-3 days')),
 (NULL, 'demo@reviewscan.example', 'business.deactivated', 'business', 104, 'northwind-repairs', datetime('now', '-1 days'));
