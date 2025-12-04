/**
 * Fonction utilitaire pour formater les nombres
 */
export function formatNumber(num: number): string {
  return num.toLocaleString('fr-FR');
}

/**
 * Fonction pour lire les nombres de manière lisible
 */
export function readableNumber(value: number, unit = ""): string {
  if (value >= 1000000) {
    return `${(value / 1000000).toFixed(2)}M ${unit}`.trim();
  }
  if (value >= 1000) {
    return `${(value / 1000).toFixed(2)}k ${unit}`.trim();
  }
  return `${value.toFixed(2)} ${unit}`.trim();
}

