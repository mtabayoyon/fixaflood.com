-- FixAFlood: review links (Google, Yelp, Facebook, BBB, other) on the Certificate of Satisfaction.
-- Links are set in the portal: Forms > Document settings. Every customer sees the same links (no review gating).
-- Run after 018. Safe to re-run.
update doc_templates set body = replace(body,
  'Thank you for your feedback. We appreciate your patronage and look forward to serving your future restoration needs.',
  E'## Share your experience\nIf you were happy with our work, a short review helps other families find help fast.\n{{review_links}}\n\nThank you for your feedback. We appreciate your patronage and look forward to serving your future restoration needs.')
where kind = 'certificate_satisfaction' and body not like '%{{review_links}}%';
update job_documents set body = replace(body,
  'Thank you for your feedback. We appreciate your patronage and look forward to serving your future restoration needs.',
  E'## Share your experience\nIf you were happy with our work, a short review helps other families find help fast.\n{{review_links}}\n\nThank you for your feedback. We appreciate your patronage and look forward to serving your future restoration needs.')
where kind = 'certificate_satisfaction' and status in ('draft','sent') and body not like '%{{review_links}}%';
select 'review links ready' as result;
