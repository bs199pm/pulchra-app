export function passwordRequirements(password: string, confirmation: string) {
  return [
    {label:'12 or more characters', met:[...password].length >= 12},
    {label:'One uppercase letter', met:/\p{Lu}/u.test(password)},
    {label:'One lowercase letter', met:/\p{Ll}/u.test(password)},
    {label:'One number', met:/[0-9]/u.test(password)},
    {label:'One symbol', met:/[^\p{L}\p{N}\s]/u.test(password)},
    {label:'Passwords match', met:confirmation.length > 0 && password === confirmation},
  ] as const;
}

export function newPasswordValid(password: string, confirmation: string): boolean {
  return new TextEncoder().encode(password).byteLength <= 128 &&
    passwordRequirements(password, confirmation).every(requirement => requirement.met);
}
