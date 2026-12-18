/**
 * shared/data/socialLinks.js
 * Centralized registry of official Scraper social channels.
 * Only entries with a non-empty verified `url` are rendered in UI and JSON-LD `sameAs`.
 */

export const SOCIAL_CHANNELS = [
  {
    id: 'youtube',
    label: 'YouTube',
    handle: '@user-tx1pp8gs3c',
    url: 'https://www.youtube.com/@user-tx1pp8gs3c',
    channelId: 'UCxJpkGMdvFwWcYTUs9M9tRg',
    ariaLabel: 'Visit official Scraper YouTube channel'
  },
  {
    id: 'instagram',
    label: 'Instagram',
    handle: '',
    url: '',
    ariaLabel: 'Visit official Scraper Instagram profile'
  },
  {
    id: 'x',
    label: 'X',
    handle: '',
    url: '',
    ariaLabel: 'Visit official Scraper X profile'
  }
];

export function getActiveSocialChannels() {
  return SOCIAL_CHANNELS.filter((item) => Boolean(item && String(item.url || '').trim()));
}

export function getSocialSameAsUrls() {
  return getActiveSocialChannels().map((item) => item.url);
}
