# Correo temporal

Genera una direccion de correo desechable, recibe codigos y enlaces en la
bandeja, y los copias y pegas donde los necesites.

- Detecta el codigo (4 a 8 digitos) y los enlaces de verificacion de cada mensaje.
- Tres proveedores con respaldo automatico: mail.tm, mail.gw y Guerrilla Mail.
  Si uno falla o te limita, prueba el siguiente.
- El servidor no guarda nada: tu correo vive en tu navegador, asi que
  reiniciar el servidor no lo pierde.
- Sin dependencias: solo Node 18 o superior.

## Ejecutar en tu computadora

    npm start

Abre http://localhost:3000

## Render

- Tipo: Web Service
- Build Command: `npm install`
- Start Command: `npm start`

## Variables opcionales

`PORT`, `REQUEST_TIMEOUT_MS` (8000), `MAILTM_BASE`, `MAILGW_BASE`, `GUERRILLA_BASE`.

Nota: algunos sitios rechazan los dominios de correo desechable. Eso no se puede
arreglar desde aqui; prueba con otro proveedor (boton "Nuevo correo").
