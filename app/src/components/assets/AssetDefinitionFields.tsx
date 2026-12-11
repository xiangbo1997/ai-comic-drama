import {
  ASSET_DEFINITION_FIELDS,
  type AssetAuthoringKind,
} from "@/lib/assets/authoring";
import { ASSET_INPUT } from "./asset-api";

export function AssetDefinitionFields({
  kind,
  value,
  disabled,
  open,
  onChange,
}: {
  kind: AssetAuthoringKind;
  value: Record<string, string>;
  disabled: boolean;
  open?: boolean;
  onChange: (key: string, value: string) => void;
}) {
  return (
    <details open={open} className="space-y-3">
      <summary className="text-primary cursor-pointer text-sm">
        结构化设定（可选）
      </summary>
      {ASSET_DEFINITION_FIELDS[kind].map(([key, label]) => (
        <label key={key} className="block text-sm">
          {label}
          <textarea
            className={`${ASSET_INPUT} mt-1`}
            value={value[key] ?? ""}
            rows={2}
            maxLength={key === "displayText" ? 500 : 1000}
            disabled={disabled}
            onChange={(event) => onChange(key, event.target.value)}
          />
        </label>
      ))}
    </details>
  );
}
