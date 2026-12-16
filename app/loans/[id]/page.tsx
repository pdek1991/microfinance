import { redirect } from "next/navigation";

export default async function LoanDetailRedirect({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/loans/${id}/ledger`);
}
