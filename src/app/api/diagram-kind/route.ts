import { handleDiagramKindRequest } from "~/server/diagram-kinds/handler";
import { DIAGRAM_KINDS } from "~/server/diagram-kinds/kinds";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

export function POST(request: Request): Promise<Response> {
  return handleDiagramKindRequest(request, DIAGRAM_KINDS);
}
