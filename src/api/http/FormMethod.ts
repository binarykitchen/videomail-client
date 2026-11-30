/*
 * How a videomail form submits: POST creates a videomail, PUT updates one.
 *
 * Lives in the API layer, so API code never has to import from the UI wrappers.
 */
export const FormMethod = {
  POST: "post",
  PUT: "put",
  GET: "get",
} as const;

export type FormMethodType = (typeof FormMethod)[keyof typeof FormMethod];
