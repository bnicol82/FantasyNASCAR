export const SERIES: Record<number, { name: string; short: string }> = {
  1: { name: "NASCAR Cup Series", short: "Cup" },
  2: { name: "NASCAR O'Reilly Auto Parts Series", short: "O'Reilly" },
  3: { name: "NASCAR Craftsman Truck Series", short: "Trucks" },
};

export const seriesShort = (id: number) => SERIES[id]?.short ?? "NASCAR";
