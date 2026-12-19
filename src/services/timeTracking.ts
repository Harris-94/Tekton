import { supabase } from "../../lib/supabase";
import { getClockInLocation, type ClockInLocation } from "../utils/location";

type ClockInParams = {
  companyUserId: string | null | undefined;
  userId: string;
  workOrderId?: string | null;
};

export async function clockInWithLocation({
  companyUserId,
  userId,
  workOrderId = null,
}: ClockInParams) {
  if (!companyUserId) {
    throw new Error("Missing company tenant ID; unable to record clock-in.");
  }

  const clockInLoc: ClockInLocation = await getClockInLocation();
  const nowIso = new Date().toISOString();

  const { data, error } = await supabase
    .from("time_entries")
    .insert({
      company_user_id: companyUserId,
      user_id: userId,
      work_order_id: workOrderId,
      clock_in_at: nowIso,
      clock_in_latitude: clockInLoc.latitude,
      clock_in_longitude: clockInLoc.longitude,
      clock_in_address: clockInLoc.address,
    })
    .select()
    .single();

  if (error) {
    throw error;
  }

  return data;
}