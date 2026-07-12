export class ApiProblem extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
  }
}

export const notFound = (entity: string) => new ApiProblem(404, "NOT_FOUND", `${entity}을(를) 찾을 수 없음`);
