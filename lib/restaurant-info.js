// Restaurant contact details printed on KOTs and bills. Whatever is saved in
// Settings → General wins; these placeholders print until it is filled in.

export const PLACEHOLDER_ADDRESS = "Shop No. 1, Main Market Road, Your City - 000000";
export const PLACEHOLDER_PHONE = "+91 90000 00000";

export function restaurantContact(settings) {
  const general = settings?.general || {};
  return {
    address: general.address || PLACEHOLDER_ADDRESS,
    phone: general.phone || PLACEHOLDER_PHONE,
  };
}
