import '@esri/calcite-components/components/calcite-icon';

type IconName = NonNullable<HTMLCalciteIconElement['icon']>;

/** A Calcite UI icon (the icon set of the ArcGIS widgets), sized 16 px. */
export function Icon({ name }: { name: IconName }) {
  return <calcite-icon icon={name} scale="s" aria-hidden="true" />;
}
