export type PasswordStrengthLabel = "Too Short" | "Weak" | "Fair" | "Good" | "Strong";

export interface PasswordStrengthResult {
  score: 0 | 1 | 2 | 3 | 4;
  label: PasswordStrengthLabel;
  meetsMinimum: boolean;
  checks: {
    minLength: boolean;
    hasLowercase: boolean;
    hasUppercase: boolean;
    hasNumber: boolean;
    hasSymbol: boolean;
  };
}

export const MIN_NEW_PASSWORD_LENGTH = 8;

export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  const pwd = password || "";
  const checks = {
    minLength: pwd.length >= MIN_NEW_PASSWORD_LENGTH,
    hasLowercase: /[a-z]/.test(pwd),
    hasUppercase: /[A-Z]/.test(pwd),
    hasNumber: /\d/.test(pwd),
    hasSymbol: /[^A-Za-z0-9]/.test(pwd),
  };

  if (!checks.minLength) {
    return {
      score: 0,
      label: "Too Short",
      meetsMinimum: false,
      checks,
    };
  }

  const variety = [
    checks.hasLowercase,
    checks.hasUppercase,
    checks.hasNumber,
    checks.hasSymbol,
  ].filter(Boolean).length;

  let score: 1 | 2 | 3 | 4 = 1;
  if (variety >= 4 && pwd.length >= 10) {
    score = 4;
  } else if (variety >= 3 || pwd.length >= 12) {
    score = 3;
  } else if (variety >= 2) {
    score = 2;
  }

  const labels: Record<1 | 2 | 3 | 4, PasswordStrengthLabel> = {
    1: "Weak",
    2: "Fair",
    3: "Good",
    4: "Strong",
  };

  return {
    score,
    label: labels[score],
    meetsMinimum: true,
    checks,
  };
}
