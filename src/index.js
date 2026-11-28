require("dotenv").config();
const {
  Client, GatewayIntentBits, EmbedBuilder, Events, PermissionFlagsBits, AttachmentBuilder
} = require("discord.js");
const { createCanvas, loadImage } = require("@napi-rs/canvas");
const GIFEncoder = require("gifencoder");
const { db, statements, ensureUser, transactions } = require("./db");

const { DISCORD_TOKEN, ADMIN_USER_IDS = "" } = process.env;
if (!DISCORD_TOKEN) throw new Error("Missing DISCORD_TOKEN in .env");

const configuredAdmins = new Set(ADMIN_USER_IDS.split(",").map(id => id.trim()).filter(Boolean));
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const palette = {
  bronze: 0x9b6a43, silver: 0x9aa7b2, gold: 0xf0b429,
  special: 0x7b4ce0, promo: 0x13a8a8
};
const packNames = { normal: "NORMAL PACK", rare: "RARE PACK", special: "SPECIAL PACK", promo: "PROMO PACK" };
const prices = { normal: 100, rare: 300, special: 750, promo: 1500 };

function isAdmin(interaction) {
  return configuredAdmins.has(interaction.user.id) ||
    interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);
}
function formatTime(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return [h ? `${h}h` : "", m ? `${m}m` : "", `${s}s`].filter(Boolean).join(" ");
}
function cardEmbed(player, cardId, packType) {
  const color = palette[player.rarity] || palette.bronze;
  return new EmbedBuilder()
    .setColor(color)
    .setTitle("⚽ MLS GURU  •  " + (player.rarity || "bronze").toUpperCase() + " CARD")
    .setDescription(`**${player.name}**\n${player.club} • ${player.position}\n\n`)
    .addFields(
      { name: "OVR", value: `**${player.rating}**`, inline: true },
      { name: "CARD ID", value: `#${cardId}`, inline: true },
      { name: "PACK", value: packNames[packType], inline: true },
      { name: "PAC", value: String(player.pac ?? 0), inline: true },
      { name: "SHO", value: String(player.sho ?? 0), inline: true },
      { name: "PAS", value: String(player.pas ?? 0), inline: true },
      { name: "DRI", value: String(player.dri ?? 0), inline: true },
      { name: "DEF", value: String(player.def ?? 0), inline: true },
      { name: "PHY", value: String(player.phy ?? 0), inline: true }
    )
    .setFooter({ text: "MLS GURU • Collect the league" })
    .setTimestamp();
}
async function loadPlayerPhoto(player) {
  if (!player.image_url) return null;
  try { const response = await fetch(player.image_url); if (!response.ok) throw new Error("Image download failed"); return await loadImage(Buffer.from(await response.arrayBuffer())); }
  catch (error) { console.error("Player image error:", error.message); return null; }
}
function drawCover(ctx, image, x, y, w, h) {
  const scale = Math.max(w / image.width, h / image.height), sw = w / scale, sh = h / scale;
  ctx.drawImage(image, (image.width-sw)/2, (image.height-sh)/2, sw, sh, x, y, w, h);
}
async function renderPlayerCard(player, cardId, packType) {
  const W = 900, H = 1300;
  const canvas = createCanvas(W, H), ctx = canvas.getContext("2d");
  const selectedDesign = player.card_design_id ? db.prepare("SELECT image_url FROM card_designs WHERE id = ?").get(player.card_design_id) : null;
  const custom = selectedDesign || db.prepare("SELECT image_url FROM card_templates WHERE rarity IN (?, 'all') ORDER BY CASE WHEN rarity = ? THEN 0 ELSE 1 END LIMIT 1").get(player.rarity, player.rarity);
  if (custom?.image_url) {
    try {
      const response = await fetch(custom.image_url);
      if (!response.ok) throw new Error("Template download failed");
      const template = await loadImage(Buffer.from(await response.arrayBuffer()));
      drawCover(ctx, template, 0, 0, W, H);
      const photo = await loadPlayerPhoto(player);
      if (photo) drawCover(ctx, photo, 300, 175, 500, 570);
      ctx.textAlign = "left"; ctx.shadowColor = "#000"; ctx.shadowBlur = 8; ctx.fillStyle = "#fff";
      ctx.font = "bold 100px Arial"; ctx.fillText(String(player.rating), 92, 245);
      ctx.font = "bold 34px Arial"; ctx.fillText(String(player.position).toUpperCase(), 100, 292);
      ctx.font = "bold 58px Arial"; ctx.fillText(String(player.name).toUpperCase().slice(0, 18), 95, 835);
      ctx.font = "bold 30px Arial"; ctx.fillText(String(player.club).toUpperCase().slice(0, 28), 100, 880);
      const stats = [["PAC", player.pac ?? 0], ["SHO", player.sho ?? 0], ["PAS", player.pas ?? 0], ["DRI", player.dri ?? 0], ["DEF", player.def ?? 0], ["PHY", player.phy ?? 0]];
      stats.forEach((item, i) => { const px = 220 + (i % 3) * 230, py = 1010 + Math.floor(i / 3) * 115; ctx.textAlign = "center"; ctx.font = "bold 50px Arial"; ctx.fillText(String(item[1]), px, py); ctx.font = "bold 23px Arial"; ctx.fillText(item[0], px, py + 34); });
      ctx.shadowBlur = 0;
      return canvas.toBuffer("image/png");
    } catch (error) { console.error("Custom card template error:", error.message); }
  }
  const themes = {
    bronze: ["#4b291b", "#a96a40", "#f2c18b"],
    silver: ["#35414e", "#9aaab9", "#f1f5fa"],
    gold: ["#4b3508", "#c79b27", "#ffe89a"],
    special: ["#211044", "#7046b7", "#d8bdff"],
    promo: ["#063b43", "#087d83", "#8affef"]
  };
  const t = themes[player.rarity] || themes.bronze;
  const cardPath = (x, y, w, h) => {
    ctx.beginPath(); ctx.moveTo(x + 70, y); ctx.lineTo(x + w - 70, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + 70); ctx.lineTo(x + w, y + h - 70);
    ctx.quadraticCurveTo(x + w, y + h, x + w - 70, y + h); ctx.lineTo(x + 70, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - 70); ctx.lineTo(x, y + 70);
    ctx.quadraticCurveTo(x, y, x + 70, y); ctx.closePath();
  };

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#080b16"); bg.addColorStop(0.5, "#1b2438"); bg.addColorStop(1, "#050711");
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

  ctx.save(); ctx.shadowColor = t[2]; ctx.shadowBlur = 38;
  cardPath(42, 32, 816, 1236);
  const foil = ctx.createLinearGradient(60, 20, 840, 1260);
  foil.addColorStop(0, t[2]); foil.addColorStop(0.24, t[1]);
  foil.addColorStop(0.52, t[0]); foil.addColorStop(0.8, t[1]); foil.addColorStop(1, t[2]);
  ctx.fillStyle = foil; ctx.fill(); ctx.restore();

  cardPath(58, 48, 784, 1204); ctx.fillStyle = "#101522"; ctx.fill();
  ctx.save(); cardPath(66, 56, 768, 1188); ctx.clip();
  for (let i = -900; i < 1500; i += 72) {
    ctx.strokeStyle = "rgba(255,255,255,0.045)"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(i, 55); ctx.lineTo(i + 1050, 1300); ctx.stroke();
  }
  const glow = ctx.createRadialGradient(460, 390, 20, 460, 390, 500);
  glow.addColorStop(0, "rgba(255,255,255,0.13)"); glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow; ctx.fillRect(65, 55, 770, 900); ctx.restore();

  ctx.textAlign = "center"; ctx.fillStyle = t[2]; ctx.font = "bold 26px Arial";
  ctx.fillText("MLS GURU", 450, 112);
  ctx.fillStyle = "rgba(255,255,255,0.72)"; ctx.font = "bold 18px Arial";
  ctx.fillText(String(player.rarity || "BRONZE").toUpperCase() + " • ULTIMATE TEAM", 450, 145);

  ctx.textAlign = "left"; ctx.fillStyle = t[2]; ctx.font = "bold 104px Arial";
  ctx.fillText(String(player.rating), 105, 285);
  ctx.font = "bold 30px Arial"; ctx.fillText(String(player.position).toUpperCase(), 112, 328);
  ctx.strokeStyle = t[2]; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(108, 350); ctx.lineTo(218, 350); ctx.stroke();

  const photo = await loadPlayerPhoto(player);
  if (photo) {
    ctx.save(); ctx.beginPath(); ctx.roundRect(245, 190, 545, 565, 22); ctx.clip();
    drawCover(ctx, photo, 245, 190, 545, 565);
    const shade = ctx.createLinearGradient(245, 570, 245, 755);
    shade.addColorStop(0, "rgba(5,8,16,0)"); shade.addColorStop(1, "rgba(5,8,16,0.82)");
    ctx.fillStyle = shade; ctx.fillRect(245, 570, 545, 185); ctx.restore();
  } else {
    ctx.fillStyle = "rgba(255,255,255,0.08)"; ctx.beginPath(); ctx.roundRect(245, 190, 545, 565, 22); ctx.fill();
    ctx.textAlign = "center"; ctx.fillStyle = "#fff"; ctx.font = "bold 34px Arial"; ctx.fillText("PLAYER PHOTO", 517, 490);
  }

  ctx.textAlign = "left"; ctx.fillStyle = "#fff"; ctx.shadowColor = "#000"; ctx.shadowBlur = 12;
  ctx.font = "bold 62px Arial"; ctx.fillText(String(player.name).toUpperCase().slice(0, 18), 108, 845);
  ctx.shadowBlur = 0; ctx.fillStyle = t[2]; ctx.font = "bold 27px Arial";
  ctx.fillText(String(player.club).toUpperCase().slice(0, 32), 112, 890);
  ctx.strokeStyle = "rgba(255,255,255,0.28)"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(108, 925); ctx.lineTo(792, 925); ctx.stroke();

  const stats = [["PAC", player.pac ?? 0], ["SHO", player.sho ?? 0], ["PAS", player.pas ?? 0],
    ["DRI", player.dri ?? 0], ["DEF", player.def ?? 0], ["PHY", player.phy ?? 0]];
  const sx = 225, sy = 1000, dx = 225, dy = 116;
  stats.forEach((item, i) => {
    const x = sx + (i % 3) * dx, y = sy + Math.floor(i / 3) * dy;
    ctx.textAlign = "center"; ctx.fillStyle = "#fff"; ctx.font = "bold 51px Arial";
    ctx.fillText(String(item[1]), x, y);
    ctx.fillStyle = t[2]; ctx.font = "bold 23px Arial"; ctx.fillText(item[0], x, y + 34);
  });

  // Keep pack name out of the card; the Discord message already identifies the pack.
  ctx.strokeStyle = "rgba(255,255,255,0.22)"; ctx.beginPath(); ctx.moveTo(230, 1170); ctx.lineTo(670, 1170); ctx.stroke();
  ctx.textAlign = "center"; ctx.fillStyle = "rgba(255,255,255,0.62)"; ctx.font = "bold 17px Arial";
  ctx.fillText("MLS GURU  •  PLAYER CARD #" + cardId, 450, 1220);
  return canvas.toBuffer("image/png");
}
async function renderWalkoutGif(player) {
  const w=720,h=405,encoder=new GIFEncoder(w,h),chunks=[],stream=encoder.createReadStream();stream.on("data",c=>chunks.push(c));
  const finished=new Promise((resolve,reject)=>{stream.on("end",()=>resolve(Buffer.concat(chunks)));stream.on("error",reject);});
  const photo=await loadPlayerPhoto(player);encoder.start();encoder.setRepeat(0);encoder.setQuality(10);
  for(let i=0;i<20;i++){
    const canvas=createCanvas(w,h),ctx=canvas.getContext("2d"),p=i/19,bg=ctx.createLinearGradient(0,0,w,h);
    bg.addColorStop(0,"#030611");bg.addColorStop(.5,"#142345");bg.addColorStop(1,"#030611");ctx.fillStyle=bg;ctx.fillRect(0,0,w,h);
    for(let b=0;b<7;b++){ctx.save();ctx.translate(w/2,0);ctx.rotate((b-3)*.2+Math.sin(i/3+b)*.035);ctx.fillStyle="rgba(70,190,255,.13)";ctx.fillRect(-12,0,24,h);ctx.restore();}
    if(photo&&i>=5){ctx.save();ctx.globalAlpha=Math.min(1,(i-4)/8);const pw=220+45*p;drawCover(ctx,photo,(w-pw)/2,35,pw,300);ctx.restore();}
    else{ctx.fillStyle="#000";ctx.beginPath();ctx.ellipse(360,180,75,110,0,0,Math.PI*2);ctx.fill();ctx.fillRect(295,255,130,100);}
    ctx.textAlign="center";ctx.fillStyle="#fff";ctx.shadowColor="#39caff";ctx.shadowBlur=18;ctx.font="bold 34px Arial";ctx.fillText(i<6?"MLS GURU":i<14?"WALKOUT INCOMING":"WALKOUT!",360,48);
    if(i>=14){ctx.font="bold 54px Arial";ctx.fillText(String(player.rating)+" OVR",360,380);}ctx.shadowBlur=0;encoder.setDelay(115);encoder.addFrame(ctx);
  }encoder.finish();return finished;
}
function adminDenied(interaction) {
  return interaction.reply({ content: "❌ You don't have permission to use this admin command.", ephemeral: true });
}

client.once(Events.ClientReady, readyClient => {
  console.log(`MLS Guru is online as ${readyClient.user.tag}`);
});

client.on(Events.InteractionCreate, async interaction => {
  if (interaction.isAutocomplete()) {
    if (["addplayer", "editplayer"].includes(interaction.commandName)) {
      const focused = interaction.options.getFocused(true);
      if (focused.name === "card_design") {
        const matches = statements.searchCardDesigns.all(`%${focused.value}%`);
        return interaction.respond(matches.map(item => ({ name: item.name.slice(0, 100), value: String(item.id) })));
      }
    }
    return;
  }
  if (!interaction.isChatInputCommand()) return;
  const now = Math.floor(Date.now() / 1000);
  try {
    const command = interaction.commandName;
    if (command === "daily") {
      const result = transactions.claimDaily(interaction.user.id, now);
      if (!result.ok) return interaction.reply({ content: `⏳ You already claimed today's reward. Come back in **${formatTime(result.remaining)}**.`, ephemeral: true });
      return interaction.reply(`🎁 Daily reward claimed! **+200 coins** and **+1 free Normal pack credit**. Balance: **${result.user.coins} coins**.`);
    }
    if (command === "work") {
      const amount = 50 + Math.floor(Math.random() * 101);
      const result = transactions.earnWork(interaction.user.id, now, amount);
      if (!result.ok) return interaction.reply({ content: `⏳ You're on cooldown. Try again in **${formatTime(result.remaining)}**.`, ephemeral: true });
      return interaction.reply(`💼 You completed an MLS league task and earned **${amount} coins**! Balance: **${result.user.coins} coins**.`);
    }
    if (command === "pack") {
      const type = interaction.options.getString("type", true);
      const result = transactions.openPack(interaction.user.id, type, now);
      if (!result.ok && result.reason === "empty") return interaction.reply({ content: "There aren't any eligible opted-in players in this pack pool yet. Ask players to use /consent, then an admin can add their cards.", ephemeral: true });
      if (!result.ok && result.reason === "coins") return interaction.reply({ content: `You need **${result.cost} coins** for this pack, but you only have **${result.balance}**. Use /daily or /work.`, ephemeral: true });
      const prefix = result.usedFree ? "🎟️ Your free daily pack!" : `🪙 You spent ${prices[type]} coins.`;
      const player = result.player, isWalkout = player.rating >= 86, isBoard = player.rating >= 83 && player.rating <= 85;
      await interaction.deferReply();
      const tunnel = new EmbedBuilder().setColor(0x101522).setTitle("🌑 MLS GURU • PACK OPENING").setDescription("**THE STADIUM IS LIGHTING UP...**\n\n*The player is approaching the tunnel.*").setFooter({text:prefix});
      await interaction.editReply({embeds:[tunnel]});await new Promise(resolve=>setTimeout(resolve,900));
      if(isWalkout||isBoard){
        const gif=await renderWalkoutGif(player),gifFile=new AttachmentBuilder(gif,{name:"mls-guru-walkout.gif"});
        const reveal=new EmbedBuilder().setColor(isWalkout?0xf0b429:0x9aa7b2).setTitle(isWalkout?"🚨 WALKOUT!":"✨ BOARDS!").setDescription("**THE PLAYER IS WALKING OUT...**").setImage("attachment://mls-guru-walkout.gif").setFooter({text:"MLS GURU • THE REVEAL"});
        await interaction.editReply({embeds:[reveal],files:[gifFile]});await new Promise(resolve=>setTimeout(resolve,2800));
      }else{const reveal=new EmbedBuilder().setColor(0x9b6a43).setTitle("👤 PLAYER REVEAL").setDescription("**A PLAYER IS EMERGING FROM THE TUNNEL...**");await interaction.editReply({embeds:[reveal]});await new Promise(resolve=>setTimeout(resolve,1100));}
      const png=await renderPlayerCard(player,result.cardId,type),file=new AttachmentBuilder(png,{name:"mls-guru-player-card.png"});
      await interaction.editReply({content:prefix,embeds:[cardEmbed(player,result.cardId,type).setImage("attachment://mls-guru-player-card.png")],files:[file]});
      return;
    }
    if (command === "collection") {
      const user = ensureUser(interaction.user.id);
      const cards = statements.collection.all(interaction.user.id);
      if (!cards.length) return interaction.reply({ content: `Your collection is empty. Open a /pack to get started.\nCoins: **${user.coins}** • Free Normal packs: **${user.free_packs}**`, ephemeral: true });
      const lines = cards.slice(0, 20).map(c => `**#${c.card_id}** • ${c.name} — ${c.rating} OVR • ${c.club} (${c.rarity})\nPAC ${c.pac} • SHO ${c.sho} • PAS ${c.pas} • DRI ${c.dri} • DEF ${c.def} • PHY ${c.phy}`);
      const embed = new EmbedBuilder().setColor(0x171c2e).setTitle(`⚽ ${interaction.user.globalName || interaction.user.username}'s MLS Guru Collection`)
        .setDescription(lines.join("\n"))
        .setFooter({ text: `${cards.length} cards • ${user.coins} coins • ${user.free_packs} free packs` });
      return interaction.reply({ embeds: [embed], ephemeral: true });
    }
    if (command === "sell") {
      const result = transactions.sellCard(interaction.user.id, interaction.options.getInteger("card_id", true));
      if (!result.ok) return interaction.reply({ content: "I couldn't find that card in your collection. Check its ID with /collection.", ephemeral: true });
      const user = ensureUser(interaction.user.id);
      return interaction.reply(`💰 Card sold for **${result.payout} coins**. Your balance is now **${user.coins} coins**.`);
    }
    if (command === "leaderboard") {
      const rows = statements.leaderboard.all();
      if (!rows.length) return interaction.reply("No collectors yet. Be the first to use /daily!");
      const lines = rows.map((row, i) => `**${i + 1}.** <@${row.user_id}> — ${row.card_count} cards • best OVR ${row.best_rating} • ${row.coins} coins`);
      const embed = new EmbedBuilder().setColor(0x171c2e).setTitle("🏆 MLS GURU COLLECTORS").setDescription(lines.join("\n"));
      return interaction.reply({ embeds: [embed] });
    }
    if (["addcoins", "addplayer", "editplayer", "removeplayer", "setcardtemplate", "addcard"].includes(command) && !isAdmin(interaction)) return adminDenied(interaction);

    if (command === "addcoins") {
      const target = interaction.options.getUser("user", true);
      const amount = interaction.options.getInteger("amount", true);
      ensureUser(target.id);
      statements.addCoins.run(amount, target.id);
      const balance = statements.getUser.get(target.id).coins;
      return interaction.reply({ content: `🪙 Added **${amount.toLocaleString()} coins** to <@${target.id}>. New balance: **${balance.toLocaleString()} coins**.`, ephemeral: true });
    }
    if (command === "addcard") {
      const name = interaction.options.getString("name", true).trim();
      const image = interaction.options.getAttachment("image", true);
      if (!image.contentType?.startsWith("image/")) return interaction.reply({ content: "Please upload a PNG, JPG, or WEBP image.", ephemeral: true });
      try {
        const result = statements.addCardDesign.run(name, image.url, now);
        return interaction.reply({ content: `✅ Saved card design **${name}** (ID #${result.lastInsertRowid}). You can now choose it in /addplayer or /editplayer.`, ephemeral: true });
      } catch (error) {
        if (String(error.message).includes("UNIQUE")) return interaction.reply({ content: "A card design with that name already exists. Use a different name.", ephemeral: true });
        throw error;
      }
    }
    if (command === "carddesigns") {
      const designs = statements.listCardDesigns.all();
      if (!designs.length) return interaction.reply({ content: "No saved card designs yet. An admin can upload one with /addcard.", ephemeral: true });
      return interaction.reply({ content: "**Uploaded card designs**\n" + designs.map(item => `• **${item.name}** — ID #${item.id}`).join("\n"), ephemeral: true });
    }
    if (command === "addplayer") {
      const member = interaction.options.getUser("user", true);
      const existing = statements.players.all().find(p => p.discord_user_id === member.id);
      if (existing) return interaction.reply({ content: `That member already has a player card (ID #${existing.id}). Use /editplayer.`, ephemeral: true });
      const name = interaction.options.getString("name", true);
      const club = interaction.options.getString("club", true);
      const position = interaction.options.getString("position", true);
      const rating = interaction.options.getInteger("rating", true);
      const rarity = interaction.options.getString("rarity", true);
      const image = interaction.options.getAttachment("image", true);
      const selectedDesign = interaction.options.getString("card_design");
      const designId = selectedDesign ? Number.parseInt(selectedDesign, 10) : null;
      if (designId && !statements.getCardDesign.get(designId)) return interaction.reply({ content: "That card design no longer exists. Choose another one.", ephemeral: true });
      if (!image.contentType?.startsWith("image/")) return interaction.reply({ content: "Please upload an image file (PNG, JPG, or WEBP).", ephemeral: true });
      const pac = interaction.options.getInteger("pac") ?? 0;
      const sho = interaction.options.getInteger("sho") ?? 0;
      const pas = interaction.options.getInteger("pas") ?? 0;
      const dri = interaction.options.getInteger("dri") ?? 0;
      const def = interaction.options.getInteger("def") ?? 0;
      const phy = interaction.options.getInteger("phy") ?? 0;
      ensureUser(member.id);
      const result = statements.addPlayer.run(member.id, name, club, position, rating, rarity, designId, image.url, pac, sho, pas, dri, def, phy, now);
      return interaction.reply(`✅ Added **${name}** — ${club} • ${position} • **${rating} OVR** (${rarity}) with their photo. Player ID: **#${result.lastInsertRowid}**.`);
    }
    if (command === "editplayer") {
      const id = interaction.options.getInteger("player_id", true);
      if (!statements.getPlayer.get(id)) return interaction.reply({ content: "Player not found.", ephemeral: true });
      const result = statements.updatePlayer.run(
        interaction.options.getInteger("rating"),
        interaction.options.getString("rarity"),
        interaction.options.getString("club"),
        interaction.options.getString("position"),
        interaction.options.getString("card_design") ? Number.parseInt(interaction.options.getString("card_design"), 10) : null,
        interaction.options.getInteger("pac"),
        interaction.options.getInteger("sho"),
        interaction.options.getInteger("pas"),
        interaction.options.getInteger("dri"),
        interaction.options.getInteger("def"),
        interaction.options.getInteger("phy"),
        id
      );
      return interaction.reply(result.changes ? `✅ Updated player **#${id}**.` : "No changes were made.");
    }
    if (command === "setcardtemplate") {
      const rarity = interaction.options.getString("rarity", true);
      const image = interaction.options.getAttachment("image", true);
      if (!image.contentType?.startsWith("image/")) return interaction.reply({ content: "Please upload a PNG, JPG, or WEBP image.", ephemeral: true });
      statements.setCardTemplate.run(rarity, image.url, now);
      return interaction.reply({ content: `✅ Custom card template saved for **${rarity === "all" ? "all rarities" : rarity}**. New packs will use it.`, ephemeral: true });
    }
    if (command === "removeplayer") {
      const id = interaction.options.getInteger("player_id", true);
      const player = statements.getPlayer.get(id);
      if (!player) return interaction.reply({ content: "Player not found.", ephemeral: true });
      statements.removePlayer.run(id);
      return interaction.reply(`🗑️ Removed **${player.name}** and all copies of that card from collections.`);
    }
  } catch (error) {
    console.error("Command error:", error);
    const message = { content: "Something went wrong while running that command. Please try again.", ephemeral: true };
    if (interaction.replied || interaction.deferred) await interaction.followUp(message).catch(() => {});
    else await interaction.reply(message).catch(() => {});
  }
});

client.login(DISCORD_TOKEN);
