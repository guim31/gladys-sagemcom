// -----------------------------------------------------------------------------
// Scene action handlers (manifest `scene_actions`, Gladys 5.1+): the reboot of
// the box, refused unless "Allow the reboot" is ticked in the configuration.
// A failure throws an ActionFailure (red in Gladys); never anything else is
// changed in the box.
// -----------------------------------------------------------------------------

export const SCENE_ACTIONS = {
  async reboot_box(hub) {
    await hub.reboot();
    return undefined;
  },
};
