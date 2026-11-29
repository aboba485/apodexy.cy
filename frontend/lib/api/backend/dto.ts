/**
 * The backend's wire types that the frontend reads, by name. They are generated from the
 * backend's OpenAPI document and live in the backend's integration kit; nothing is copied,
 * so they cannot drift from the API. Type-only: none of this reaches the browser.
 */

import type { components } from "../../../../integration/frontend/schema";

type Schemas = components["schemas"];

export type SessionDto = Schemas["SessionOut"];
export type TokenDto = Schemas["TokenOut"];
export type WorkspaceDto = Schemas["WorkspaceOut"];
export type WorkspacePartyDto = Schemas["WorkspaceParty"];
export type CityStatusDto = Schemas["CityStatus"];
export type CityServiceDto = Schemas["CityService"];
export type CityDevicesDto = Schemas["CityDevices"];
export type InvoiceSummaryDto = Schemas["InvoiceSummary"];
export type InvoiceDetailDto = Schemas["InvoiceDetail"];
export type InvoicePageDto = Schemas["InvoicePage"];
export type LineDto = Schemas["LineOut"];
export type EvidencePanelDto = Schemas["EvidencePanel"];
export type FinancingDto = Schemas["FinancingOfferOut"];
export type OperationDto = Schemas["OperationOut"];
export type PublicSummaryDto = Schemas["PublicSummary"];
export type PublicInvoiceDto = Schemas["PublicInvoice"];
export type PublicPageDto = Schemas["PublicPage"];
