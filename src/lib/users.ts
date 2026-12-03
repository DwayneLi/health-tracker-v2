export const FAMILY_MEMBERS = [
  { user_id: "admin", display_name: "跳哥", avatar: "🙂" },
  { user_id: "family", display_name: "太太", avatar: "🙂" },
] as const;

export type FamilyMember = (typeof FAMILY_MEMBERS)[number];

export function findMember(id: unknown): FamilyMember | undefined {
  return FAMILY_MEMBERS.find((member) => member.user_id === id);
}
