import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DriverProfile } from "@/components/driver-profile";
import { getDriver, getDriverView } from "@/lib/services/drivers";
import { getDriverNews } from "@/lib/services/news";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ series?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await getDriver(Number((await params).id)))?.fullName ?? "Driver" };
}

export default async function DriverPage({ params, searchParams }: Props) {
  const view = await getDriverView(Number((await params).id), Number((await searchParams).series));
  if (!view) notFound();
  return <DriverProfile view={view} news={await getDriverNews(view.driver.fullName)} base={`/drivers/${view.driver.id}`} back={{ href: `/drivers?series=${view.series}`, label: "All drivers" }} />;
}
