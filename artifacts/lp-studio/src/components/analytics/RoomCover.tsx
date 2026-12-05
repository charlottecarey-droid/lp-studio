/** The hub's cover as stored on the page. Mirrors the server's RoomCoverInput. The cover is edited under Cover and branding. */
export interface HubCover {
  headline: string;
  eyebrow: string;
  coverStyle: "fade" | "split" | "fullbleed" | "light";
  coverPhotoScrolls: boolean;
}
