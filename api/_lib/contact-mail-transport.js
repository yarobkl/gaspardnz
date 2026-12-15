import nodemailer from "nodemailer";

// Use the verified domain only for internal CRM contact alerts.
export function contactMailTransport(currentFrom, currentTransport, credentials = process.env.GNZ_CONTACT_RESEND_SMTP_KEY) {
  let transport;
  if (!credentials) return {
    from: currentFrom,
    send: currentTransport ? (message) => (transport ||= currentTransport()).sendMail(message) : null,
  };
  return {
    from: "no-reply@gaspardnz.style",
    send: (message) => (transport ||= nodemailer.createTransport({
      host: "smtp.resend.com", port: 465, secure: true,
      auth: { user: "resend", pass: credentials },
      connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000,
    })).sendMail({ ...message, from: "GaspardNZ <no-reply@gaspardnz.style>" }),
  };
}
