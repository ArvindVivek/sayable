// Renders three icon buttons 2 seconds after load, like a single-page app. Tests the MutationObserver.
setTimeout(() => {
  const spa = document.getElementById("spa");
  spa.textContent = "";
  const row = document.createElement("div");
  row.className = "draft";
  const title = document.createElement("span");
  title.textContent = "Draft: October update";
  row.append(title);
  for (const [id, icon] of [["f6", "pencil"], ["f7", "copy"], ["f8", "trash"]]) {
    const b = document.createElement("button");
    b.id = id;
    b.className = "tool";
    const i = document.createElement("i");
    i.className = `fa fa-${icon}`;
    b.append(i);
    row.append(b);
  }
  spa.append(row);
}, 2000);
