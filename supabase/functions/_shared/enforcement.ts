type AuthenticatedRpcClient = {
  rpc: (name: string, args?: Record<string, unknown>) => Promise<{ error: { message?: string } | null }>;
};

/** Rechecks account access before an Edge Function uses service-role queries for a signed-in user. */
export async function activeAccountError(client: AuthenticatedRpcClient): Promise<string | null> {
  const { error } = await client.rpc('tec_enforcement_assert_active');
  return error?.message ?? null;
}
