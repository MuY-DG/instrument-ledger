import type { StockLedgerState } from "../types";
import { formatLocalDateTime } from "./engine";

export const COMMON_UNITS = [
  "件",
  "个",
  "支",
  "盒",
  "包",
  "卷",
  "套",
  "瓶",
  "粒",
  "组",
] as const;

export const COMMON_CATEGORIES = [
  "量具配件",
  "检测耗材",
  "工装备件",
  "校准标件",
  "车间辅料",
  "其他物资",
] as const;

export const COMMON_DEPARTMENTS = [
  "IQC 来料检验",
  "IPQC 制程巡检",
  "OQC 出货检验",
  "计量实验室",
  "CNC 车间",
  "品质工程部",
] as const;

function offsetStamp(now: Date, daysAgo: number, hour: number, minute: number): string {
  const d = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - daysAgo,
    hour,
    minute
  );
  return formatLocalDateTime(d);
}

/**
 * Generates an opt-in realistic QI/QC laboratory consumable & spare-parts ledger
 * so users can preview the workflow in 1 click without polluting an empty ledger by default.
 */
export function createSampleStockLedgerState(now: Date = new Date()): StockLedgerState {
  const t0 = offsetStamp(now, 10, 9, 0);
  const t1 = offsetStamp(now, 7, 10, 15);
  const t2 = offsetStamp(now, 5, 14, 30);
  const t3 = offsetStamp(now, 3, 9, 20);
  const t4 = offsetStamp(now, 2, 15, 45);
  const t5 = offsetStamp(now, 1, 11, 10);
  const t6 = offsetStamp(now, 0, 8, 50);
  const t7 = offsetStamp(now, 0, 10, 25);

  return {
    version: 1,
    items: [
      {
        id: "demo-sr44",
        name: "数显卡尺纽扣电池",
        spec: "SR44 / 1.55V 氧化银",
        unit: "粒",
        category: "量具配件",
        location: "计量室 A-01 抽屉",
        initialStock: 10,
        minStock: 10,
        note: "三丰/成量数显卡尺与千分尺通用",
        createdAt: t0,
        updatedAt: t7,
      },
      {
        id: "demo-cmm-stylus",
        name: "三坐标红宝石测针",
        spec: "M2 × Ø2.0 × L20mm",
        unit: "支",
        category: "量具配件",
        location: "CMM 恒温室 B-02",
        initialStock: 4,
        minStock: 3,
        note: "Renishaw 标准直测针，易损件需及时补货",
        createdAt: t0,
        updatedAt: t6,
      },
      {
        id: "demo-wipe",
        name: "光学无尘擦拭纸",
        spec: "4×4 英寸 / 300片装",
        unit: "包",
        category: "检测耗材",
        location: "实验室耗材柜 C-01",
        initialStock: 6,
        minStock: 4,
        note: "影像仪镜头与量块表面擦拭专用",
        createdAt: t0,
        updatedAt: t5,
      },
      {
        id: "demo-tag-pass",
        name: "校准合格证标签贴",
        spec: "绿色防水 30×15mm (500枚/卷)",
        unit: "卷",
        category: "校准标件",
        location: "计量室 A-03 抽屉",
        initialStock: 2,
        minStock: 2,
        note: "月度外校与内校复贴使用",
        createdAt: t0,
        updatedAt: t4,
      },
      {
        id: "demo-oil",
        name: "量具防锈保养油",
        spec: "100ml 滴瓶装",
        unit: "瓶",
        category: "检测耗材",
        location: "计量室 A-04 化学品柜",
        initialStock: 3,
        minStock: 2,
        note: "通止规、块规入库封存涂油",
        createdAt: t0,
        updatedAt: t3,
      },
    ],
    transactions: [
      {
        id: "demo-tx-1",
        itemId: "demo-sr44",
        itemName: "数显卡尺纽扣电池",
        type: "in",
        quantity: 30,
        recipient: "林文静",
        department: "计量实验室",
        occurredAt: t1,
        note: "月度采购入库单 PO-202612-018",
        createdAt: `${t1}:00.000`,
      },
      {
        id: "demo-tx-2",
        itemId: "demo-sr44",
        itemName: "数显卡尺纽扣电池",
        type: "out",
        quantity: 8,
        recipient: "张伟",
        department: "IQC 来料检验",
        occurredAt: t2,
        note: "更换来料区 8 把数显卡尺电池",
        createdAt: `${t2}:00.000`,
      },
      {
        id: "demo-tx-3",
        itemId: "demo-wipe",
        itemName: "光学无尘擦拭纸",
        type: "in",
        quantity: 10,
        recipient: "林文静",
        department: "计量实验室",
        occurredAt: t2,
        note: "季度实验室耗材补仓",
        createdAt: `${t2}:10.000`,
      },
      {
        id: "demo-tx-4",
        itemId: "demo-oil",
        itemName: "量具防锈保养油",
        type: "out",
        quantity: 1,
        recipient: "王磊",
        department: "CNC 车间",
        occurredAt: t3,
        note: "螺纹塞规周末保养领用",
        createdAt: `${t3}:00.000`,
      },
      {
        id: "demo-tx-5",
        itemId: "demo-tag-pass",
        itemName: "校准合格证标签贴",
        type: "out",
        quantity: 1,
        recipient: "陈敏",
        department: "计量实验室",
        occurredAt: t4,
        note: "12 月外校量具贴标",
        createdAt: `${t4}:00.000`,
      },
      {
        id: "demo-tx-6",
        itemId: "demo-wipe",
        itemName: "光学无尘擦拭纸",
        type: "out",
        quantity: 3,
        recipient: "李明",
        department: "IPQC 制程巡检",
        occurredAt: t5,
        note: "二次元影像仪日常清洁",
        createdAt: `${t5}:00.000`,
      },
      {
        id: "demo-tx-7",
        itemId: "demo-cmm-stylus",
        itemName: "三坐标红宝石测针",
        type: "out",
        quantity: 2,
        recipient: "陈敏",
        department: "计量实验室",
        occurredAt: t6,
        note: "2号机撞针更换 + 备用一支",
        createdAt: `${t6}:00.000`,
      },
      {
        id: "demo-tx-8",
        itemId: "demo-sr44",
        itemName: "数显卡尺纽扣电池",
        type: "out",
        quantity: 6,
        recipient: "周婷",
        department: "OQC 出货检验",
        occurredAt: t7,
        note: "出货检具组常规领用",
        createdAt: `${t7}:00.000`,
      },
    ],
  };
}
