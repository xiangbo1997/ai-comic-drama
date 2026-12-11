import { Button } from "@/components/ui/button";
import {
  PREFERRED_IMAGE_RATIOS,
  type AssetImageOption,
  type AssetImageRatio,
} from "@/lib/assets/image-options";

export function ImageAspectOptions({
  options,
  value,
  disabled,
  onChange,
}: {
  options: AssetImageOption[];
  value?: AssetImageRatio;
  disabled?: boolean;
  onChange: (ratio: AssetImageRatio) => void;
}) {
  const ratios = [
    ...new Set([
      ...PREFERRED_IMAGE_RATIOS,
      ...options.map((option) => option.value),
    ]),
  ];
  return (
    <fieldset disabled={disabled} className="space-y-2">
      <legend className="mb-2 text-sm">画幅比例</legend>
      <div className="grid grid-cols-3 gap-2">
        {ratios.map((ratio) => {
          const option = options.find((item) => item.value === ratio);
          return (
            <Button
              key={ratio}
              type="button"
              size="sm"
              className="whitespace-normal"
              variant={value === ratio ? "secondary" : "outline"}
              aria-pressed={value === ratio}
              disabled={!option}
              title={
                option?.size?.replace("x", " × ") ??
                option?.label ??
                "当前模型不提供该画幅"
              }
              onClick={() => onChange(ratio)}
            >
              {ratio}
            </Button>
          );
        })}
      </div>
      {options.length > 0 && (
        <p className="text-muted-foreground text-xs">
          {options
            .find((item) => item.value === value)
            ?.size?.replace("x", " × ") ??
            options.find((item) => item.value === value)?.label}
          {ratios.length > options.length && " · 灰色画幅需更换支持的模型"}
        </p>
      )}
    </fieldset>
  );
}
