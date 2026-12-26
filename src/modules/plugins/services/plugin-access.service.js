export function studentPluginWhere(userId) {
  return {
    published: true,
    course: {
      is: {
        enrollments: { some: {
          user_id: userId,
          user: { role: "STUDENT" },
          status: "ACTIVE",
          OR: [{ expires_at: null }, { expires_at: { gt: new Date() } }],
        } },
        payments: { some: { user_id: userId, status: "COMPLETED" } },
      },
    },
  };
}
