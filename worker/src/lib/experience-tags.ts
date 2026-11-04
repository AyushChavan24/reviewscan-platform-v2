export interface TagGroup { name: string; tags: string[] }

const COMMON_VALUE = ['Good value for money', 'Fair pricing', 'Price felt high'];

export const EXPERIENCE_TAGS: Record<string, TagGroup[]> = {
  restaurant: [
    { name: 'Food', tags: ['Delicious food', 'Fresh ingredients', 'Good presentation', 'Generous portions', 'Average food quality', 'Food could be improved'] },
    { name: 'Service', tags: ['Friendly staff', 'Quick service', 'Helpful team', 'Professional service', 'Long waiting time', 'Service could improve'] },
    { name: 'Ambience', tags: ['Clean environment', 'Comfortable seating', 'Pleasant atmosphere', 'Family friendly'] },
    { name: 'Value', tags: COMMON_VALUE },
  ],
  beauty: [
    { name: 'Result', tags: ['Loved the result', 'Careful attention to detail', 'Understood my preferences', 'Result was as expected', 'Result could be improved'] },
    { name: 'Service', tags: ['Friendly staff', 'Professional service', 'Helpful advice', 'Felt well cared for', 'Appointment felt rushed', 'Long waiting time'] },
    { name: 'Studio', tags: ['Clean studio', 'Relaxing atmosphere', 'Comfortable experience', 'Good hygiene'] },
    { name: 'Value', tags: COMMON_VALUE },
  ],
  healthcare: [
    { name: 'Consultation', tags: ['Doctor explained clearly', 'Helpful consultation', 'Listened carefully'] },
    { name: 'Staff', tags: ['Friendly staff', 'Professional team', 'Helpful reception'] },
    { name: 'Clinic', tags: ['Clean clinic', 'Comfortable environment', 'Easy appointment booking'] },
    { name: 'Service', tags: ['Clear communication', 'Good follow-up', 'Well-organized appointment'] },
    { name: 'Improvements', tags: ['Long waiting time', 'Appointment delays', 'Communication could improve', 'Pricing concerns'] },
  ],
  hotel: [
    { name: 'Room', tags: ['Clean room', 'Comfortable bed', 'Spacious room', 'Room matched expectations', 'Room could be cleaner', 'Room needs maintenance'] },
    { name: 'Service', tags: ['Welcoming staff', 'Helpful team', 'Quick check-in', 'Professional service', 'Slow check-in', 'Service could improve'] },
    { name: 'Stay', tags: ['Peaceful stay', 'Convenient location', 'Good facilities', 'Family friendly', 'Noise was an issue'] },
    { name: 'Value', tags: COMMON_VALUE },
  ],
  retail: [
    { name: 'Products', tags: ['Good product quality', 'Wide selection', 'Found what I needed', 'Products well displayed', 'Limited selection', 'Quality could be improved'] },
    { name: 'Service', tags: ['Friendly staff', 'Helpful advice', 'Quick checkout', 'Professional service', 'Long waiting time', 'Service could improve'] },
    { name: 'Store', tags: ['Clean store', 'Easy to navigate', 'Pleasant atmosphere', 'Convenient location'] },
    { name: 'Value', tags: COMMON_VALUE },
  ],
  services: [
    { name: 'Expertise', tags: ['Knowledgeable team', 'Clear explanations', 'Practical advice', 'Attention to detail', 'Advice could be clearer'] },
    { name: 'Service', tags: ['Professional service', 'Friendly team', 'Responsive communication', 'Reliable support', 'Slow response', 'Service could improve'] },
    { name: 'Process', tags: ['Easy process', 'Kept me informed', 'Completed on time', 'Well organised', 'Process took too long'] },
    { name: 'Value', tags: COMMON_VALUE },
  ],
  general: [
    { name: 'Experience', tags: ['Great overall experience', 'Met my expectations', 'Easy and convenient', 'Attention to detail', 'Experience was average', 'Experience could be improved'] },
    { name: 'Service', tags: ['Friendly team', 'Helpful staff', 'Quick service', 'Professional service', 'Long waiting time', 'Service could improve'] },
    { name: 'Place', tags: ['Clean environment', 'Pleasant atmosphere', 'Well organised', 'Convenient location'] },
    { name: 'Value', tags: COMMON_VALUE },
  ],
};

export function categoryKey(industry: string): string {
  return industry in EXPERIENCE_TAGS ? industry : 'general';
}

export function allowedTags(industry: string): Set<string> {
  return new Set(EXPERIENCE_TAGS[categoryKey(industry)].flatMap((g) => g.tags));
}
