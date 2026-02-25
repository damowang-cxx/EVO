declare module "screenshot-desktop" {
  interface ScreenshotOptions {
    filename?: string;
    format?: "png" | "jpg";
    screen?: string;
    linuxLibrary?: "scrot" | "imagemagick";
  }

  interface DisplayInfo {
    id: string;
    name: string;
  }

  interface ScreenshotDesktop {
    (options?: ScreenshotOptions): Promise<Buffer | string>;
    all(options?: ScreenshotOptions): Promise<Buffer[]>;
    listDisplays(): Promise<DisplayInfo[]>;
  }

  const screenshot: ScreenshotDesktop;
  export default screenshot;
}

