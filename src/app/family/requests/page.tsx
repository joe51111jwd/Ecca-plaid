import { redirect } from "next/navigation";

/** /family/requests — the list lives on the household page. */
export default function FamilyRequestsPage() {
  redirect("/family#fam-requests");
}
