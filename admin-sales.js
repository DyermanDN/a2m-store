(() => {
  const get = id => document.getElementById(id);
  const form = get('staff-sale-form');
  const lines = get('sale-lines');
  const submit = get('sale-submit');
  const feedback = get('sale-feedback');
  const history = get('sales-history');
  const channels = { LIVE: 'Live', PRESENCIAL: 'Presencial', OTRO: 'Otro' };
  const money = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' });
  const date = new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima', dateStyle: 'short', timeStyle: 'short'
  });
  let products = [];
  let page = 0;
  let pendingSale;
  let busy = false;
  let lineSequence = 0;
  let historyRequest = 0;

  async function request(path, options) {
    const response = await fetch('/api/admin/' + path, { cache: 'no-store', ...options });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      const error = new Error(data.error || 'No se pudo completar la operación.');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function send(path, method, body) {
    return request(path, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
  }

  function addLine() {
    if (lines.children.length >= 40) return;
    const id = ++lineSequence;
    const row = document.createElement('div');
    row.className = 'staff-line';
    row.innerHTML = `
      <div class="field-group">
        <label for="sale-product-${id}">Perfume</label>
        <select id="sale-product-${id}" data-product class="field-input" required></select>
      </div>
      <div class="field-group">
        <label for="sale-size-${id}">Presentación</label>
        <select id="sale-size-${id}" data-size class="field-input" required></select>
      </div>
      <div class="field-group">
        <label for="sale-qty-${id}">Cantidad</label>
        <input id="sale-qty-${id}" data-qty class="field-input" type="number" min="1" max="999" value="1" required />
      </div>
      <button type="button" data-remove class="btn-secondary" aria-label="Quitar línea ${id}">Quitar</button>
      <p class="staff-availability"></p>`;
    lines.append(row);
    fillProducts(row);
    updateTotal();
  }

  function available(product) {
    return product && !product.agotado ? product.stock : 0;
  }

  function fillProducts(row) {
    const field = row.querySelector('[data-product]');
    const selected = field.value;
    field.replaceChildren(new Option('Elegir perfume', ''));
    for (const product of products) {
      const option = new Option(`${product.marca} · ${product.nombre}${available(product) ? '' : ' (agotado)'}`, product.id);
      option.disabled = !available(product) && product.id !== selected;
      field.add(option);
    }
    field.value = selected;
    fillSizes(row);
  }

  function fillSizes(row) {
    const product = products.find(item => item.id === row.querySelector('[data-product]').value);
    const field = row.querySelector('[data-size]');
    const selected = field.value;
    const sizes = product?.sizes?.length ? product.sizes : product ? [{ ml: product.tamanio_ml || 100 }] : [];
    field.replaceChildren();
    sizes.forEach((size, index) => {
      const price = index === 0 ? product.precio_soles : size.price ?? product.precio_soles;
      const option = new Option(`${size.ml} ml · ${money.format(price)}`, size.ml);
      option.dataset.price = price;
      field.add(option);
    });
    if (sizes.some(size => String(size.ml) === selected)) field.value = selected;
    row.querySelector('.staff-availability').textContent = product
      ? `${available(product)} unidades disponibles`
      : '';
  }

  function updateTotal() {
    let total = 0;
    const counts = new Map();
    let valid = lines.children.length > 0;
    for (const row of lines.children) {
      const id = row.querySelector('[data-product]').value;
      const size = row.querySelector('[data-size]').selectedOptions[0];
      const qty = row.querySelector('[data-qty]').valueAsNumber;
      if (!id || !size || !Number.isInteger(qty) || qty < 1 || qty > 999) {
        valid = false;
        continue;
      }
      const count = (counts.get(id) ?? 0) + qty;
      counts.set(id, count);
      if (count > available(products.find(product => product.id === id))) valid = false;
      total += Math.round(Number(size.dataset.price) * 100) * qty;
    }
    get('sale-total').textContent = money.format(total / 100);
    submit.disabled = busy || (!pendingSale && (!valid || get('sale-items').disabled));
    submit.textContent = pendingSale ? 'Reintentar registro' : 'Registrar venta';
    for (const button of lines.querySelectorAll('[data-remove]')) {
      button.disabled = lines.children.length === 1;
    }
  }

  async function loadProducts() {
    try {
      products = (await request('ventas/productos')).productos;
      if (!lines.children.length) addLine();
      else for (const row of lines.children) fillProducts(row);
      get('sale-items').disabled = busy || Boolean(pendingSale);
    } catch {
      get('sale-items').disabled = true;
      if (!pendingSale) feedback.textContent = 'No se pudo cargar el inventario. Vuelve a abrir Ventas del equipo.';
    }
    updateTotal();
  }

  function renderSale(sale) {
    const card = document.createElement('article');
    card.className = 'staff-sale';
    const heading = document.createElement('strong');
    heading.textContent = `${channels[sale.canal]} · ${money.format(sale.total_soles)}`;
    const meta = document.createElement('p');
    meta.textContent = `${date.format(new Date(sale.created_at))} · ${sale.vendedor}`;
    const list = document.createElement('ul');
    for (const item of sale.items) {
      const line = document.createElement('li');
      line.textContent = `${item.cantidad} × ${item.nombre} · ${item.ml} ml`;
      list.append(line);
    }
    card.append(heading, meta, list);
    return card;
  }

  async function loadHistory(nextPage = page) {
    const current = ++historyRequest;
    try {
      const data = await request(`ventas?pagina=${nextPage}`);
      if (current !== historyRequest) return;
      page = nextPage;
      history.replaceChildren(...data.ventas.map(renderSale));
      if (!data.ventas.length) history.textContent = 'Todavía no hay ventas registradas.';
      get('sales-prev').hidden = page === 0;
      get('sales-next').hidden = !data.hayMas;
    } catch {
      if (current === historyRequest) history.textContent = 'No se pudo cargar el historial.';
    }
  }

  get('sales-prev').addEventListener('click', () => loadHistory(Math.max(0, page - 1)));
  get('sales-next').addEventListener('click', () => loadHistory(page + 1));
  get('sale-add-line').addEventListener('click', addLine);
  lines.addEventListener('input', event => {
    if (event.target.matches('[data-product]')) fillSizes(event.target.closest('.staff-line'));
    updateTotal();
  });
  lines.addEventListener('click', event => {
    if (event.target.closest('[data-remove]') && lines.children.length > 1) {
      event.target.closest('.staff-line').remove();
      updateTotal();
    }
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || submit.disabled) return;
    if (!pendingSale) {
      pendingSale = {
        id: crypto.randomUUID(),
        canal: get('sale-channel').value,
        items: [...lines.children].map(row => ({
          producto: row.querySelector('[data-product]').value,
          ml: Number(row.querySelector('[data-size]').value),
          cantidad: row.querySelector('[data-qty]').valueAsNumber
        }))
      };
    }
    busy = true;
    get('sale-items').disabled = true;
    get('sale-channel').disabled = true;
    feedback.textContent = 'Guardando venta…';
    updateTotal();
    try {
      const { venta } = await send('ventas', 'POST', pendingSale);
      pendingSale = undefined;
      lines.replaceChildren();
      feedback.textContent = `Venta registrada por ${money.format(venta.total_soles)}. Stock actualizado.`;
      document.dispatchEvent(new Event('a2m:sale-created'));
      await loadHistory(0);
    } catch (error) {
      if (error.status >= 400 && error.status < 500) {
        pendingSale = undefined;
        feedback.textContent = error.message;
      } else {
        feedback.textContent = 'No se pudo confirmar la venta. Usa Reintentar registro para comprobarla sin duplicarla.';
      }
    } finally {
      busy = false;
      get('sale-channel').disabled = Boolean(pendingSale);
      if (!pendingSale) await loadProducts();
      updateTotal();
    }
  });

  const advisorForm = get('advisor-form');
  const advisorList = get('advisor-list');
  const advisorFeedback = get('advisor-feedback');
  async function loadAdvisors() {
    try {
      const { asesores } = await request('asesores');
      advisorList.replaceChildren();
      if (!asesores.length) advisorList.textContent = 'Todavía no hay asesores habilitados.';
      for (const advisor of asesores) {
        const row = document.createElement('li');
        const label = document.createElement('span');
        label.textContent = advisor.nombres ? `${advisor.nombres} · DNI ${advisor.dni}` : `DNI ${advisor.dni}`;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn-secondary';
        button.textContent = 'Quitar acceso';
        button.addEventListener('click', () => changeAccess(advisor.dni, false, button));
        row.append(label, button);
        advisorList.append(row);
      }
    } catch (error) {
      advisorFeedback.textContent = error.message;
    }
  }
  async function changeAccess(dni, habilitado, button) {
    button.disabled = true;
    try {
      await send('asesores', 'PATCH', { dni, habilitado });
      advisorFeedback.textContent = habilitado ? 'Acceso habilitado.' : 'Acceso retirado.';
      if (habilitado) advisorForm.reset();
      await loadAdvisors();
    } catch (error) {
      advisorFeedback.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }
  advisorForm.addEventListener('submit', event => {
    event.preventDefault();
    changeAccess(get('advisor-dni').value.trim(), true, advisorForm.querySelector('button'));
  });

  document.addEventListener('a2m:staff-view', event => {
    if (event.detail === 'sales') {
      if (!busy && !pendingSale) loadProducts();
      loadHistory();
    } else {
      loadAdvisors();
    }
  });
})();
