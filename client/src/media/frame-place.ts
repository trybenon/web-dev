/** Общее для разборов MKV и MP4: что они отдают и чем отвечают на отказ. */

/** Где в исходном файле лежит кадр: смещение и размер в байтах. */
export interface FramePlace {
  offset: number;
  size: number;
}

/** Файл устроен так, что показать место кадра нельзя. */
export class UnknownLayout extends Error {}
