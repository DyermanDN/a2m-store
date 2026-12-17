export const wholesaleMinimum = 3;
export const wholesaleDeliveryNote = 'Te contactaremos por WhatsApp para coordinar la entrega y el costo del envío. Ese costo se paga por separado.';

export function unitPrice(retail, baseRetail, wholesale, isWholesale) {
  const regular = Number(retail);
  if (!isWholesale || wholesale == null || Number(baseRetail) <= 0) return regular;
  return Math.round(regular * Number(wholesale) / Number(baseRetail) * 100) / 100;
}
