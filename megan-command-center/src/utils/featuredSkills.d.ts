export type FeaturedSkill = { id: string; name: string; description?: string; category?: string; enabled: boolean };
export declare function getFeaturedSkills(skills: FeaturedSkill[], limit?: number): FeaturedSkill[];
