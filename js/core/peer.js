const RTC_CONFIG = { iceServers: [] };

export class TerraPeer {
  constructor({ onState = () => {}, onMessage = () => {} } = {}) {
    this.onState = onState;
    this.onMessage = onMessage;
    this.pc = null;
    this.channel = null;
  }

  createConnection() {
    this.close();
    this.pc = new RTCPeerConnection(RTC_CONFIG);
    this.pc.addEventListener("connectionstatechange", () => {
      this.onState(this.pc?.connectionState || "closed");
    });
    this.pc.addEventListener("iceconnectionstatechange", () => {
      if (this.pc?.iceConnectionState === "failed") {
        this.onState("failed");
      }
    });
    this.pc.addEventListener("datachannel", (event) => {
      this.attachChannel(event.channel);
    });
    return this.pc;
  }

  attachChannel(channel) {
    this.channel = channel;
    channel.addEventListener("open", () => this.onState("connected"));
    channel.addEventListener("close", () => this.onState("disconnected"));
    channel.addEventListener("error", () => this.onState("error"));
    channel.addEventListener("message", (event) => {
      this.onMessage({ text: String(event.data), time: Date.now(), outgoing: false });
    });
  }

  async waitForIceGathering() {
    if (this.pc.iceGatheringState === "complete") return;
    await new Promise((resolve) => {
      const timeout = window.setTimeout(resolve, 15000);
      this.pc.addEventListener("icegatheringstatechange", () => {
        if (this.pc?.iceGatheringState === "complete") {
          window.clearTimeout(timeout);
          resolve();
        }
      });
    });
  }

  exportDescription(description) {
    return JSON.stringify({
      app: "TerraNet",
      version: 1,
      type: description.type,
      sdp: description.sdp
    });
  }

  parseDescription(raw, expectedType) {
    const data = JSON.parse(raw);
    if (data?.app !== "TerraNet" || data.version !== 1 ||
        data.type !== expectedType || typeof data.sdp !== "string" ||
        data.sdp.length > 100000) {
      throw new Error("This is not a valid TerraNet " + expectedType + " code.");
    }
    return { type: data.type, sdp: data.sdp };
  }

  async createOffer() {
    const pc = this.createConnection();
    this.attachChannel(pc.createDataChannel("terranet-messages", { ordered: true }));
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await this.waitForIceGathering();
    return this.exportDescription(pc.localDescription);
  }

  async acceptOffer(rawOffer) {
    const offer = this.parseDescription(rawOffer, "offer");
    const pc = this.createConnection();
    await pc.setRemoteDescription(offer);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await this.waitForIceGathering();
    return this.exportDescription(pc.localDescription);
  }

  async acceptAnswer(rawAnswer) {
    if (!this.pc) throw new Error("Create a connection offer first.");
    const answer = this.parseDescription(rawAnswer, "answer");
    await this.pc.setRemoteDescription(answer);
  }

  send(text) {
    if (!this.channel || this.channel.readyState !== "open") {
      throw new Error("No peer is connected yet.");
    }
    this.channel.send(text);
  }

  close() {
    if (this.channel) {
      this.channel.close();
      this.channel = null;
    }
    if (this.pc) {
      this.pc.close();
      this.pc = null;
    }
    this.onState("closed");
  }
}
